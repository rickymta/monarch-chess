package report

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
)

const (
	defaultPageSize = 20
	maxPageSize     = 50
	maxPage         = 1 << 20
)

// AdminDeps are the AdminService dependencies.
type AdminDeps struct {
	Pool    *pgxpool.Pool
	Queries *store.Queries
	Now     func() time.Time
	Log     *slog.Logger
}

// AdminService implements monarchv1connect.AdminReportServiceHandler.
// Authorisation is enforced by the admin interceptor before a handler runs.
type AdminService struct {
	monarchv1connect.UnimplementedAdminReportServiceHandler // forward compatibility
	d                                                       AdminDeps
}

var _ monarchv1connect.AdminReportServiceHandler = (*AdminService)(nil)

// NewAdminService returns an AdminService; nil Now and Log get defaults.
func NewAdminService(d AdminDeps) *AdminService {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &AdminService{d: d}
}

func (s *AdminService) internal(err error) error {
	s.d.Log.Error("admin report service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func statusText(st monarchv1.ReportStatus) (string, bool) {
	for k, v := range statusProto {
		if v == st {
			return k, true
		}
	}
	return "", false
}

// summaries loads the UserSummary of every valid id in refs.
func (s *AdminService) summaries(ctx context.Context, q *store.Queries, refs []pgtype.UUID) (map[pgtype.UUID]*monarchv1.UserSummary, error) {
	var ids []pgtype.UUID
	for _, id := range refs {
		if id.Valid {
			ids = append(ids, id)
		}
	}
	out := map[pgtype.UUID]*monarchv1.UserSummary{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := q.ListUsersByIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, u := range rows {
		out[u.ID] = account.FullSummary(u)
	}
	return out, nil
}

// ListReports lists reports. The open queue is oldest first; any other view
// (including all statuses) is newest first.
func (s *AdminService) ListReports(ctx context.Context, req *connect.Request[monarchv1.ListReportsRequest]) (*connect.Response[monarchv1.ListReportsResponse], error) {
	m := req.Msg
	page, size := int32(1), int32(defaultPageSize)
	if pr := m.Page; pr != nil {
		if pr.Page > 0 {
			page = int32(min(pr.Page, maxPage))
		}
		if pr.PageSize > 0 {
			size = int32(min(pr.PageSize, maxPageSize))
		}
	}
	var status pgtype.Text
	if st, ok := statusText(m.Status); ok {
		status = pgtype.Text{String: st, Valid: true}
	}
	var target pgtype.UUID
	if m.TargetId != "" {
		id, err := uuid.Parse(m.TargetId)
		if err != nil {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		target = pgtype.UUID{Bytes: id, Valid: true}
	}
	q := s.d.Queries
	rows, err := q.AdminListReports(ctx, store.AdminListReportsParams{
		Status: status, TargetID: target, OldestFirst: m.Status == monarchv1.ReportStatus_REPORT_STATUS_OPEN,
		PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := q.AdminCountReports(ctx, store.AdminCountReportsParams{Status: status, TargetID: target})
	if err != nil {
		return nil, s.internal(err)
	}
	var refs []pgtype.UUID
	for _, r := range rows {
		refs = append(refs, r.ReporterID, r.TargetID, r.HandledBy)
	}
	names, err := s.summaries(ctx, q, refs)
	if err != nil {
		return nil, s.internal(err)
	}
	out := make([]*monarchv1.Report, 0, len(rows))
	for _, r := range rows {
		out = append(out, ReportProto(r, names))
	}
	return connect.NewResponse(&monarchv1.ListReportsResponse{
		Reports: out, Page: &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

// ResolveReport marks an open report resolved.
func (s *AdminService) ResolveReport(ctx context.Context, req *connect.Request[monarchv1.ResolveReportRequest]) (*connect.Response[monarchv1.ResolveReportResponse], error) {
	r, err := s.handle(ctx, req.Msg.GetReportId(), req.Msg.GetNote(), "resolved", audit.ActionReportResolve)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.ResolveReportResponse{Report: r}), nil
}

// DismissReport marks an open report dismissed.
func (s *AdminService) DismissReport(ctx context.Context, req *connect.Request[monarchv1.DismissReportRequest]) (*connect.Response[monarchv1.DismissReportResponse], error) {
	r, err := s.handle(ctx, req.Msg.GetReportId(), req.Msg.GetNote(), "dismissed", audit.ActionReportDismiss)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.DismissReportResponse{Report: r}), nil
}

type handledState struct {
	Status string `json:"status"`
	Note   string `json:"note,omitempty"`
}

// handle moves an open report to status and audits it in the same transaction.
// The UPDATE is conditional on status = 'open', so of two concurrent callers
// only one succeeds.
func (s *AdminService) handle(ctx context.Context, reportID, note, status, action string) (*monarchv1.Report, error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	id, err := uuid.Parse(reportID)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgReportNotFound)
	}
	now := s.d.Now().UTC()
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	row, err := q.AdminHandleReport(ctx, store.AdminHandleReportParams{
		ID:        pgtype.UUID{Bytes: id, Valid: true},
		Status:    status,
		HandledAt: pgtype.Timestamptz{Time: now, Valid: true},
		HandledBy: pgtype.UUID{Bytes: p.UserID, Valid: true},
		Note:      note,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// Either it does not exist or someone handled it first.
		if _, gerr := q.GetReportByID(ctx, pgtype.UUID{Bytes: id, Valid: true}); gerr != nil {
			if errors.Is(gerr, pgx.ErrNoRows) {
				return nil, apperr.New(connect.CodeNotFound, apperr.MsgReportNotFound)
			}
			return nil, s.internal(gerr)
		}
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgReportHandled)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if err := audit.Record(ctx, q, now, audit.Entry{
		Action: action, TargetType: audit.TargetReport, TargetID: id.String(),
		Before: handledState{Status: "open"}, After: handledState{Status: status, Note: note}, Reason: note,
	}); err != nil {
		return nil, s.internal(err)
	}
	names, err := s.summaries(ctx, q, []pgtype.UUID{row.ReporterID, row.TargetID, row.HandledBy})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, s.internal(err)
	}
	return ReportProto(row, names), nil
}

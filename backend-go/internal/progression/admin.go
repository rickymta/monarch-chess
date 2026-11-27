package progression

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/store"
)

const (
	defaultPageSize = 20
	maxPageSize     = 50
	maxPage         = 1 << 20
)

// AdminService implements monarchv1connect.AdminProgressionServiceHandler.
// Authorisation is enforced by the admin interceptor before a handler runs.
type AdminService struct {
	monarchv1connect.UnimplementedAdminProgressionServiceHandler // forward compatibility
	d                                                            Deps
}

var _ monarchv1connect.AdminProgressionServiceHandler = (*AdminService)(nil)

// NewAdminService returns an AdminService; nil Now and Log get defaults.
func NewAdminService(d Deps) *AdminService {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &AdminService{d: d}
}

func (s *AdminService) internal(err error) error {
	s.d.Log.Error("admin progression service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func outboxProto(r store.ProgressionOutbox) *monarchv1.OutboxRow {
	out := &monarchv1.OutboxRow{
		GameId:        uuid.UUID(r.GameID.Bytes).String(),
		Kind:          r.Kind,
		Attempts:      uint32(max(r.Attempts, 0)),
		LastError:     r.LastError.String,
		CreatedAt:     timestamppb.New(r.CreatedAt.Time),
		NextAttemptAt: timestamppb.New(r.NextAttemptAt.Time),
	}
	if r.ProcessedAt.Valid {
		out.ProcessedAt = timestamppb.New(r.ProcessedAt.Time)
	}
	return out
}

// ListOutbox lists outbox rows, newest first. Failed rows are the ones the
// worker gave up on (attempts >= MaxAttempts).
func (s *AdminService) ListOutbox(ctx context.Context, req *connect.Request[monarchv1.ListOutboxRequest]) (*connect.Response[monarchv1.ListOutboxResponse], error) {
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
	filter := "all"
	switch m.Filter {
	case monarchv1.OutboxFilter_OUTBOX_FILTER_FAILED:
		filter = "failed"
	case monarchv1.OutboxFilter_OUTBOX_FILTER_PENDING:
		filter = "pending"
	}
	rows, err := s.d.Queries.AdminListOutbox(ctx, store.AdminListOutboxParams{
		Filter: filter, MaxAttempts: MaxAttempts, PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := s.d.Queries.AdminCountOutbox(ctx, store.AdminCountOutboxParams{Filter: filter, MaxAttempts: MaxAttempts})
	if err != nil {
		return nil, s.internal(err)
	}
	out := make([]*monarchv1.OutboxRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, outboxProto(r))
	}
	return connect.NewResponse(&monarchv1.ListOutboxResponse{
		Rows: out, Page: &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

// RetryOutbox makes a given-up row due again: attempts back to 0 and due now,
// last_error kept for the operator. A row that is still being retried by the
// worker (attempts < MaxAttempts) is rejected with FailedPrecondition and not
// audited.
func (s *AdminService) RetryOutbox(ctx context.Context, req *connect.Request[monarchv1.RetryOutboxRequest]) (*connect.Response[monarchv1.RetryOutboxResponse], error) {
	m := req.Msg
	gameID, err := uuid.Parse(m.GameId)
	if err != nil {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	pgID := pgtype.UUID{Bytes: gameID, Valid: true}
	now := s.d.Now().UTC()
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	row, err := q.AdminLockOutboxRow(ctx, store.AdminLockOutboxRowParams{GameID: pgID, Kind: m.Kind})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgOutboxNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if row.ProcessedAt.Valid {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgOutboxProcessed)
	}
	if row.Attempts < MaxAttempts {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgOutboxNotFailed)
	}
	after, err := q.AdminRetryOutbox(ctx, store.AdminRetryOutboxParams{GameID: pgID, Kind: m.Kind, Now: ts(now)})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := audit.Record(ctx, q, now, audit.Entry{
		Action: audit.ActionProgressionRetry, TargetType: audit.TargetOutbox, TargetID: m.GameId + ":" + m.Kind,
		Before: map[string]any{"attempts": row.Attempts, "last_error": row.LastError.String},
		After:  map[string]any{"attempts": after.Attempts},
		Reason: m.Reason,
	}); err != nil {
		return nil, s.internal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.RetryOutboxResponse{Row: outboxProto(after)}), nil
}

package audit

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
)

const (
	defaultPageSize = 20
	maxPageSize     = 50
	maxPage         = 1 << 20
)

// Service implements monarchv1connect.AdminAuditServiceHandler. Authorisation
// is enforced by the admin interceptor before a handler runs.
type Service struct {
	monarchv1connect.UnimplementedAdminAuditServiceHandler // forward compatibility
	q                                                      *store.Queries
	log                                                    *slog.Logger
}

var _ monarchv1connect.AdminAuditServiceHandler = (*Service)(nil)

// NewService returns the audit log reader; a nil log gets the default logger.
func NewService(q *store.Queries, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{q: q, log: log}
}

func (s *Service) internal(err error) error {
	s.log.Error("admin audit service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func jsonValue(raw []byte) *structpb.Value {
	if len(raw) == 0 {
		return nil
	}
	v := &structpb.Value{}
	if err := v.UnmarshalJSON(raw); err != nil {
		return structpb.NewStringValue(string(raw))
	}
	return v
}

func summary(u store.User) *monarchv1.UserSummary {
	role := monarchv1.Role_ROLE_PLAYER
	switch principal.Role(u.Role) {
	case principal.RoleModerator:
		role = monarchv1.Role_ROLE_MODERATOR
	case principal.RoleAdmin:
		role = monarchv1.Role_ROLE_ADMIN
	}
	return &monarchv1.UserSummary{Id: uuid.UUID(u.ID.Bytes).String(), DisplayName: u.DisplayName, Avatar: u.Avatar, Role: role}
}

// ListAuditLog lists audit entries, newest first, optionally filtered by
// actor, action, target and time range.
func (s *Service) ListAuditLog(ctx context.Context, req *connect.Request[monarchv1.ListAuditLogRequest]) (*connect.Response[monarchv1.ListAuditLogResponse], error) {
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
	var actor pgtype.UUID
	if m.ActorId != "" {
		id, err := uuid.Parse(m.ActorId)
		if err != nil {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		actor = pgtype.UUID{Bytes: id, Valid: true}
	}
	var from, to pgtype.Timestamptz
	if m.From != nil {
		from = pgtype.Timestamptz{Time: m.From.AsTime(), Valid: true}
	}
	if m.To != nil {
		to = pgtype.Timestamptz{Time: m.To.AsTime(), Valid: true}
	}
	if from.Valid && to.Valid && from.Time.After(to.Time) {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	rows, err := s.q.AdminListAuditLog(ctx, store.AdminListAuditLogParams{
		ActorID: actor, Action: m.Action, TargetType: m.TargetType, TargetID: m.TargetId, FromAt: from, ToAt: to,
		PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := s.q.AdminCountAuditLog(ctx, store.AdminCountAuditLogParams{
		ActorID: actor, Action: m.Action, TargetType: m.TargetType, TargetID: m.TargetId, FromAt: from, ToAt: to,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	ids := make([]pgtype.UUID, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ActorID)
	}
	actors := map[pgtype.UUID]*monarchv1.UserSummary{}
	if len(ids) > 0 {
		users, err := s.q.ListUsersByIDs(ctx, ids)
		if err != nil {
			return nil, s.internal(err)
		}
		for _, u := range users {
			actors[u.ID] = summary(u)
		}
	}
	out := make([]*monarchv1.AuditEntry, 0, len(rows))
	for _, r := range rows {
		e := &monarchv1.AuditEntry{
			Id: uuid.UUID(r.ID.Bytes).String(), Actor: actors[r.ActorID], Action: r.Action,
			TargetType: r.TargetType, TargetId: r.TargetID, Before: jsonValue(r.Before), After: jsonValue(r.After),
			Reason: r.Reason, CreatedAt: timestamppb.New(r.CreatedAt.Time),
		}
		if r.Ip != nil {
			e.Ip = r.Ip.String()
		}
		out = append(out, e)
	}
	return connect.NewResponse(&monarchv1.ListAuditLogResponse{
		Entries: out, Page: &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

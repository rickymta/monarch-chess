package chat

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"log/slog"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

const (
	adminDefaultPageSize = 20
	adminMaxPageSize     = 50
	adminMaxPage         = 1 << 20
)

// AdminDeps are the AdminService dependencies.
type AdminDeps struct {
	Pool    *pgxpool.Pool
	Queries *store.Queries
	Bus     *realtime.Bus
	Now     func() time.Time
	Log     *slog.Logger
}

// AdminService implements monarchv1connect.AdminChatServiceHandler.
// Authorisation (moderator and up) is enforced by the admin interceptor.
type AdminService struct {
	monarchv1connect.UnimplementedAdminChatServiceHandler // forward compatibility
	d                                                     AdminDeps
}

var _ monarchv1connect.AdminChatServiceHandler = (*AdminService)(nil)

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
	s.d.Log.Error("admin chat service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func (s *AdminService) wrap(err error) error {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return err
	}
	return s.internal(err)
}

func actorOf(ctx context.Context) (principal.Principal, error) {
	p, ok := principal.From(ctx)
	if !ok {
		return p, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	return p, nil
}

// inTx runs fn in one transaction; non-Connect errors become Internal.
func (s *AdminService) inTx(ctx context.Context, fn func(q *store.Queries) error) error {
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(store.New(tx)); err != nil {
		return s.wrap(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return s.internal(err)
	}
	return nil
}

// adminMessage builds the console row; sender uses the full summary.
func adminMessage(m store.ChatMessage, sender store.User, deletedBy *monarchv1.UserSummary, muted pgtype.Timestamptz, dfl cosmeticDefaults) *monarchv1.AdminChatMessage {
	return &monarchv1.AdminChatMessage{
		Message:          messageProto(m.ID, m.Channel, m.Body, m.CreatedAt, account.FullSummary(sender), dfl.of(sender)),
		DeletedAt:        tsProto(m.DeletedAt),
		DeletedBy:        deletedBy,
		SenderMutedUntil: tsProto(muted),
	}
}

// ListChatMessages lists messages newest first with filters.
func (s *AdminService) ListChatMessages(ctx context.Context, req *connect.Request[monarchv1.ListChatMessagesRequest]) (*connect.Response[monarchv1.ListChatMessagesResponse], error) {
	m := req.Msg
	page, size := int32(1), int32(adminDefaultPageSize)
	if pr := m.GetPage(); pr != nil {
		if pr.Page > 0 {
			page = int32(min(pr.Page, adminMaxPage))
		}
		if pr.PageSize > 0 {
			size = int32(min(pr.PageSize, adminMaxPageSize))
		}
	}
	var chName pgtype.Text
	onlyGames := false
	switch ch := m.GetChannel(); ch {
	case "":
	case "game":
		onlyGames = true
	default:
		if _, ok := parseChannel(ch); !ok {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		chName = pgtype.Text{String: ch, Valid: true}
	}
	var user pgtype.UUID
	if m.GetUserId() != "" {
		id, err := uuid.Parse(m.GetUserId())
		if err != nil {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		user = pgUUID(id)
	}
	q := s.d.Queries
	now := s.d.Now().UTC()
	rows, err := q.AdminListChatMessages(ctx, store.AdminListChatMessagesParams{
		Now: pgTime(now), Channel: chName, OnlyGames: onlyGames, UserID: user, IncludeDeleted: m.GetIncludeDeleted(),
		PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := q.AdminCountChatMessages(ctx, store.AdminCountChatMessagesParams{
		Channel: chName, OnlyGames: onlyGames, UserID: user, IncludeDeleted: m.GetIncludeDeleted(),
	})
	if err != nil {
		return nil, s.internal(err)
	}
	var dfl cosmeticDefaults
	deleters := map[pgtype.UUID]*monarchv1.UserSummary{}
	if len(rows) > 0 {
		items, err := q.ListDefaultItems(ctx)
		if err != nil {
			return nil, s.internal(err)
		}
		dfl = loadDefaults(items)
		var ids []pgtype.UUID
		seen := map[pgtype.UUID]bool{}
		for _, r := range rows {
			if r.DeletedBy.Valid && !seen[r.DeletedBy] {
				seen[r.DeletedBy] = true
				ids = append(ids, r.DeletedBy)
			}
		}
		if len(ids) > 0 {
			us, err := q.ListUsersByIDs(ctx, ids)
			if err != nil {
				return nil, s.internal(err)
			}
			for _, u := range us {
				deleters[u.ID] = account.FullSummary(u)
			}
		}
	}
	out := make([]*monarchv1.AdminChatMessage, 0, len(rows))
	for _, r := range rows {
		cm := store.ChatMessage{ID: r.ID, Channel: r.Channel, UserID: r.User.ID, Body: r.Body, CreatedAt: r.CreatedAt, DeletedAt: r.DeletedAt, DeletedBy: r.DeletedBy}
		out = append(out, adminMessage(cm, r.User, deleters[r.DeletedBy], r.SenderMutedUntil, dfl))
	}
	return connect.NewResponse(&monarchv1.ListChatMessagesResponse{
		Messages: out, Page: &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

type messageAudit struct {
	Channel   string `json:"channel"`
	UserID    string `json:"user_id"`
	Body      string `json:"body"`
	DeletedAt string `json:"deleted_at,omitempty"`
}

// DeleteChatMessage soft-deletes a message. Deleting an already deleted
// message is FailedPrecondition (not idempotent), so two moderators acting at
// once do not write two audit rows. It publishes ChatMessageDeleted so open
// clients drop the message.
func (s *AdminService) DeleteChatMessage(ctx context.Context, req *connect.Request[monarchv1.DeleteChatMessageRequest]) (*connect.Response[monarchv1.DeleteChatMessageResponse], error) {
	p, err := actorOf(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	id, err := uuid.Parse(m.GetMessageId())
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgChatMessageNotFound)
	}
	now := s.d.Now().UTC()
	var (
		out *monarchv1.AdminChatMessage
		row store.ChatMessage
	)
	err = s.inTx(ctx, func(q *store.Queries) error {
		cur, err := q.LockChatMessage(ctx, pgUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return apperr.New(connect.CodeNotFound, apperr.MsgChatMessageNotFound)
		}
		if err != nil {
			return err
		}
		if cur.DeletedAt.Valid {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgChatAlreadyDeleted)
		}
		row, err = q.SoftDeleteChatMessage(ctx, store.SoftDeleteChatMessageParams{Now: pgTime(now), DeletedBy: pgUUID(p.UserID), ID: pgUUID(id)})
		if err != nil {
			return err
		}
		if err := audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionChatDeleteMessage, TargetType: audit.TargetChatMessage, TargetID: id.String(),
			Before: messageAudit{Channel: cur.Channel, UserID: uuid.UUID(cur.UserID.Bytes).String(), Body: cur.Body},
			After:  messageAudit{Channel: cur.Channel, UserID: uuid.UUID(cur.UserID.Bytes).String(), Body: cur.Body, DeletedAt: now.Format(time.RFC3339)},
			Reason: m.GetReason(),
		}); err != nil {
			return err
		}
		sender, err := q.GetUserByID(ctx, row.UserID)
		if err != nil {
			return err
		}
		actor, err := q.GetUserByID(ctx, pgUUID(p.UserID))
		if err != nil {
			return err
		}
		items, err := q.ListDefaultItems(ctx)
		if err != nil {
			return err
		}
		out = adminMessage(row, sender, account.FullSummary(actor), s.activeMute(ctx, q, sender.ID, now), loadDefaults(items))
		return nil
	})
	if err != nil {
		return nil, err
	}
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_ChatMessageDeleted{ChatMessageDeleted: &monarchv1.ChatMessageDeleted{
		Channel: row.Channel, MessageId: id.String(),
	}}}
	if err := s.d.Bus.Publish(context.WithoutCancel(ctx), realtime.ChatTopic(row.Channel), ev); err != nil {
		s.d.Log.Error("publish ChatMessageDeleted", "err", err, "channel", row.Channel)
	}
	return connect.NewResponse(&monarchv1.DeleteChatMessageResponse{Message: out}), nil
}

// activeMute returns the end of the user's current mute, or the zero value.
func (s *AdminService) activeMute(ctx context.Context, q *store.Queries, id pgtype.UUID, now time.Time) pgtype.Timestamptz {
	mute, err := q.GetChatMute(ctx, store.GetChatMuteParams{UserID: id, Now: pgTime(now)})
	if err != nil {
		return pgtype.Timestamptz{}
	}
	return mute.MutedUntil
}

type muteAudit struct {
	MutedUntil *string `json:"muted_until"`
}

func muteState(t pgtype.Timestamptz) muteAudit {
	if !t.Valid {
		return muteAudit{}
	}
	v := t.Time.UTC().Format(time.RFC3339)
	return muteAudit{MutedUntil: &v}
}

func roleRank(r principal.Role) int {
	switch r {
	case principal.RoleAdmin:
		return 3
	case principal.RoleModerator:
		return 2
	case principal.RolePlayer:
		return 1
	}
	return 0
}

// canActOn is the staff hierarchy of admin/users_write.go (kept in sync; the
// admin package cannot be imported here without a cycle): nobody acts on
// themselves, and only on users whose role is strictly lower than their own.
func canActOn(actor principal.Principal, target store.User) error {
	if target.ID.Bytes == actor.UserID {
		return apperr.New(connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	}
	if roleRank(principal.Role(target.Role)) >= roleRank(actor.Role) {
		return apperr.New(connect.CodePermissionDenied, apperr.MsgForbidden)
	}
	return nil
}

// lockTarget locks the target user: a missing one is NotFound, a soft-deleted
// one FailedPrecondition, and the staff hierarchy must allow the actor.
func (s *AdminService) lockTarget(ctx context.Context, q *store.Queries, p principal.Principal, id string) (store.User, error) {
	uid, err := uuid.Parse(id)
	if err != nil {
		return store.User{}, apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	}
	u, err := q.LockUserRow(ctx, pgUUID(uid))
	if errors.Is(err, pgx.ErrNoRows) {
		return store.User{}, apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	}
	if err != nil {
		return store.User{}, err
	}
	if u.DeletedAt.Valid {
		return store.User{}, apperr.New(connect.CodeFailedPrecondition, apperr.MsgTargetDeleted)
	}
	if err := canActOn(p, u); err != nil {
		return store.User{}, err
	}
	return u, nil
}

// MuteUser mutes (or re-mutes, replacing the end time) a user for the given
// minutes.
func (s *AdminService) MuteUser(ctx context.Context, req *connect.Request[monarchv1.MuteUserRequest]) (*connect.Response[monarchv1.MuteUserResponse], error) {
	p, err := actorOf(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now().UTC()
	until := now.Add(time.Duration(m.GetMinutes()) * time.Minute)
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, p, m.GetUserId())
		if err != nil {
			return err
		}
		var before pgtype.Timestamptz
		if old, err := q.LockChatMute(ctx, u.ID); err == nil {
			before = old.MutedUntil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if before.Valid && !before.Time.After(now) {
			before = pgtype.Timestamptz{} // expired: not muted before
		}
		if _, err := q.UpsertChatMute(ctx, store.UpsertChatMuteParams{
			UserID: u.ID, MutedUntil: pgTime(until), Reason: m.GetReason(), CreatedBy: pgUUID(p.UserID), CreatedAt: pgTime(now),
		}); err != nil {
			return err
		}
		return audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionChatMute, TargetType: audit.TargetUser, TargetID: m.GetUserId(),
			Before: muteState(before), After: muteState(pgTime(until)), Reason: m.GetReason(),
		})
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.MuteUserResponse{MutedUntil: tsProto(pgTime(until))}), nil
}

// UnmuteUser lifts a mute; a user who is not muted is FailedPrecondition.
func (s *AdminService) UnmuteUser(ctx context.Context, req *connect.Request[monarchv1.UnmuteUserRequest]) (*connect.Response[monarchv1.UnmuteUserResponse], error) {
	p, err := actorOf(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now().UTC()
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, p, m.GetUserId())
		if err != nil {
			return err
		}
		cur, err := q.LockChatMute(ctx, u.ID)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && !cur.MutedUntil.Time.After(now)) {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgChatNotMuted)
		}
		if err != nil {
			return err
		}
		if err := q.DeleteChatMute(ctx, u.ID); err != nil {
			return err
		}
		return audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionChatUnmute, TargetType: audit.TargetUser, TargetID: m.GetUserId(),
			Before: muteState(cur.MutedUntil), After: muteAudit{}, Reason: m.GetReason(),
		})
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.UnmuteUserResponse{}), nil
}

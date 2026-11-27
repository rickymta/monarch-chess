package admin

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/game"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/shop"
	"monarch/backend/internal/store"
)

const (
	defaultPageSize = 20
	maxPage         = 1 << 20
)

// UserDeps are the UserService dependencies.
type UserDeps struct {
	Pool    *pgxpool.Pool
	Queries *store.Queries
	// Bus, Queue and Sessions are used by the write RPCs (bans, revocation).
	Bus      *realtime.Bus
	Queue    game.QueueLeaver
	Sessions *auth.Sessions
	Now      func() time.Time
	Log      *slog.Logger
}

// UserService implements monarchv1connect.AdminUserServiceHandler.
type UserService struct {
	monarchv1connect.UnimplementedAdminUserServiceHandler // forward compatibility
	d                                                     UserDeps
}

var _ monarchv1connect.AdminUserServiceHandler = (*UserService)(nil)

// NewUserService returns a UserService; nil Now/Log get defaults.
func NewUserService(d UserDeps) *UserService {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &UserService{d: d}
}

func (s *UserService) internal(err error) error {
	s.d.Log.Error("admin user service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func pgUUID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func ts(t pgtype.Timestamptz) *timestamppb.Timestamp {
	if !t.Valid || t.InfinityModifier != pgtype.Finite {
		return nil
	}
	return timestamppb.New(t.Time)
}

// effectivePage resolves a PageRequest to its effective page and size.
func effectivePage(pr *monarchv1.PageRequest) (page, size int32) {
	page, size = 1, defaultPageSize
	if pr != nil {
		if pr.Page > 0 {
			page = int32(min(pr.Page, maxPage))
		}
		if pr.PageSize > 0 {
			size = int32(pr.PageSize)
		}
	}
	return page, size
}

// likePattern turns q into a substring ILIKE pattern with %, _ and \ literal.
func likePattern(q string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(q) + "%"
}

func roleText(r monarchv1.Role) (string, bool) {
	switch r {
	case monarchv1.Role_ROLE_PLAYER:
		return string(principal.RolePlayer), true
	case monarchv1.Role_ROLE_MODERATOR:
		return string(principal.RoleModerator), true
	case monarchv1.Role_ROLE_ADMIN:
		return string(principal.RoleAdmin), true
	}
	return "", false
}

// untilProto maps a ban deadline to its API form; permanent bans become
// apperr.Permanent. It returns nil when there is no ban in force at now.
func untilProto(until pgtype.Timestamptz, now time.Time) *timestamppb.Timestamp {
	if !until.Valid {
		return nil
	}
	switch until.InfinityModifier {
	case pgtype.Infinity:
		return timestamppb.New(apperr.Permanent)
	case pgtype.NegativeInfinity:
		return nil
	}
	if !until.Time.After(now) {
		return nil
	}
	return timestamppb.New(until.Time)
}

// toAdminUsers builds the admin view of users, loading ratings and last-seen
// times in two batched queries. Order is preserved.
func toAdminUsers(ctx context.Context, q *store.Queries, users []store.User, now time.Time) ([]*monarchv1.AdminUser, error) {
	ids := make([]pgtype.UUID, len(users))
	for i, u := range users {
		ids[i] = u.ID
	}
	ratingRows, err := q.AdminListRatingsByUsers(ctx, ids)
	if err != nil {
		return nil, err
	}
	seenRows, err := q.AdminLastSeenByUsers(ctx, ids)
	if err != nil {
		return nil, err
	}
	ratings := map[pgtype.UUID]map[string]store.Rating{}
	for _, r := range ratingRows {
		if ratings[r.UserID] == nil {
			ratings[r.UserID] = map[string]store.Rating{}
		}
		ratings[r.UserID][r.Category] = r
	}
	seen := make(map[pgtype.UUID]pgtype.Timestamptz, len(seenRows))
	for _, r := range seenRows {
		seen[r.UserID] = r.LastSeenAt
	}
	out := make([]*monarchv1.AdminUser, len(users))
	for i, u := range users {
		out[i] = toAdminUser(u, ratings[u.ID], seen[u.ID], now)
	}
	return out, nil
}

// toAdminUser maps one user row. byCat holds the user's rating rows by
// category; missing categories get the initial rating.
func toAdminUser(u store.User, byCat map[string]store.Rating, lastSeen pgtype.Timestamptz, now time.Time) *monarchv1.AdminUser {
	rs := make([]*monarchv1.Rating, 0, len(rating.All))
	for _, c := range rating.All {
		r := &monarchv1.Rating{Category: c.Proto(), Rating: rating.Initial}
		if row, ok := byCat[string(c)]; ok {
			r.Rating, r.Games = row.Rating, uint32(row.Games)
		}
		rs = append(rs, r)
	}
	level, _, _ := progression.LevelForXP(u.Xp)
	au := &monarchv1.AdminUser{
		User:          account.Summary(u),
		Email:         u.Email,
		EmailVerified: u.EmailVerifiedAt.Valid,
		Points:        u.Points,
		Ratings:       rs,
		CreatedAt:     timestamppb.New(u.CreatedAt.Time),
		Xp:            u.Xp,
		Level:         uint32(level),
		LastSeenAt:    ts(lastSeen),
		BannedUntil:   untilProto(u.BannedUntil, now),
	}
	if au.BannedUntil != nil && u.BanReason.Valid {
		au.BanReason = u.BanReason.String
	}
	return au
}

// ListUsers searches users by email/name/id with role and ban filters.
func (s *UserService) ListUsers(ctx context.Context, req *connect.Request[monarchv1.ListUsersRequest]) (*connect.Response[monarchv1.ListUsersResponse], error) {
	m := req.Msg
	now := s.d.Now()
	page, size := effectivePage(m.Page)
	var (
		id      pgtype.UUID
		pattern pgtype.Text
		role    pgtype.Text
	)
	if q := strings.TrimSpace(m.Query); q != "" {
		if parsed, err := uuid.Parse(q); err == nil {
			id = pgUUID(parsed)
		} else {
			pattern = pgtype.Text{String: likePattern(q), Valid: true}
		}
	}
	if r, ok := roleText(m.Role); ok {
		role = pgtype.Text{String: r, Valid: true}
	}
	nowTS := pgtype.Timestamptz{Time: now, Valid: true}
	total, err := s.d.Queries.AdminCountUsers(ctx, store.AdminCountUsersParams{
		ID: id, Pattern: pattern, Role: role, BannedOnly: m.BannedOnly, Now: nowTS,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	rows, err := s.d.Queries.AdminListUsers(ctx, store.AdminListUsersParams{
		ID: id, Pattern: pattern, Role: role, BannedOnly: m.BannedOnly, Now: nowTS,
		PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	users, err := toAdminUsers(ctx, s.d.Queries, rows, now)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.ListUsersResponse{
		Users: users,
		Page:  &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

// GetUser returns a user's profile with recent points, sessions, reports
// filed against them and their ban history.
func (s *UserService) GetUser(ctx context.Context, req *connect.Request[monarchv1.GetUserRequest]) (*connect.Response[monarchv1.GetUserResponse], error) {
	uid, err := uuid.Parse(req.Msg.UserId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	}
	q := s.d.Queries
	u, err := q.GetUserByID(ctx, pgUUID(uid))
	if err == pgx.ErrNoRows {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	now := s.d.Now()
	admins, err := toAdminUsers(ctx, q, []store.User{u}, now)
	if err != nil {
		return nil, s.internal(err)
	}
	txs, err := q.ListPointTransactions(ctx, store.ListPointTransactionsParams{UserID: u.ID, PageLimit: 50})
	if err != nil {
		return nil, s.internal(err)
	}
	sessRows, err := q.AdminListUserSessions(ctx, u.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	reports, err := q.AdminListReportsAgainst(ctx, u.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	bans, err := q.AdminListUserBans(ctx, u.ID)
	if err != nil {
		return nil, s.internal(err)
	}

	// Resolve every referenced user (reporters, handlers, ban authors) at once.
	var refs []pgtype.UUID
	for _, r := range reports {
		refs = append(refs, r.ReporterID, r.TargetID, r.HandledBy)
	}
	for _, b := range bans {
		refs = append(refs, b.BannedBy, b.LiftedBy)
	}
	names, err := s.summaries(ctx, refs)
	if err != nil {
		return nil, s.internal(err)
	}

	res := &monarchv1.GetUserResponse{User: admins[0]}
	for _, t := range txs {
		res.Transactions = append(res.Transactions, shop.PointTransactionProto(t))
	}
	for _, r := range sessRows {
		sp := &monarchv1.AdminSession{
			Id: uuid.UUID(r.ID.Bytes).String(), UserAgent: r.UserAgent,
			CreatedAt: ts(r.CreatedAt), LastSeenAt: ts(r.LastSeenAt), ExpiresAt: ts(r.ExpiresAt), RevokedAt: ts(r.RevokedAt),
		}
		if r.Ip != nil {
			sp.Ip = r.Ip.String()
		}
		res.Sessions = append(res.Sessions, sp)
	}
	for _, r := range reports {
		res.ReportsAgainst = append(res.ReportsAgainst, reportProto(r, names))
	}
	for _, b := range bans {
		res.Bans = append(res.Bans, banProto(b, names))
	}
	return connect.NewResponse(res), nil
}

// summaries loads the UserSummary of every valid id in refs.
func (s *UserService) summaries(ctx context.Context, refs []pgtype.UUID) (map[pgtype.UUID]*monarchv1.UserSummary, error) {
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
	rows, err := s.d.Queries.ListUsersByIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, u := range rows {
		out[u.ID] = account.Summary(u)
	}
	return out, nil
}

var reasonProto = map[string]monarchv1.ReportReason{
	"cheating": monarchv1.ReportReason_REPORT_REASON_CHEATING,
	"abuse":    monarchv1.ReportReason_REPORT_REASON_ABUSE,
	"stalling": monarchv1.ReportReason_REPORT_REASON_STALLING,
	"other":    monarchv1.ReportReason_REPORT_REASON_OTHER,
}

var statusProto = map[string]monarchv1.ReportStatus{
	"open":      monarchv1.ReportStatus_REPORT_STATUS_OPEN,
	"resolved":  monarchv1.ReportStatus_REPORT_STATUS_RESOLVED,
	"dismissed": monarchv1.ReportStatus_REPORT_STATUS_DISMISSED,
}

func reportProto(r store.Report, names map[pgtype.UUID]*monarchv1.UserSummary) *monarchv1.Report {
	out := &monarchv1.Report{
		Id:        uuid.UUID(r.ID.Bytes).String(),
		Reporter:  names[r.ReporterID],
		Target:    names[r.TargetID],
		Reason:    reasonProto[r.Reason],
		Details:   r.Details,
		Status:    statusProto[r.Status],
		CreatedAt: ts(r.CreatedAt),
		HandledAt: ts(r.HandledAt),
		HandledBy: names[r.HandledBy],
		Note:      r.Note,
	}
	if r.GameID.Valid {
		out.GameId = uuid.UUID(r.GameID.Bytes).String()
	}
	return out
}

func banProto(b store.Ban, names map[pgtype.UUID]*monarchv1.UserSummary) *monarchv1.BanRecord {
	out := &monarchv1.BanRecord{
		Id:        uuid.UUID(b.ID.Bytes).String(),
		BannedBy:  names[b.BannedBy],
		Reason:    b.Reason,
		CreatedAt: ts(b.CreatedAt),
		LiftedAt:  ts(b.LiftedAt),
		LiftedBy:  names[b.LiftedBy],
	}
	if b.LiftReason.Valid {
		out.LiftReason = b.LiftReason.String
	}
	if b.Until.InfinityModifier == pgtype.Infinity {
		out.Permanent = true
	} else {
		out.Until = ts(b.Until)
	}
	return out
}

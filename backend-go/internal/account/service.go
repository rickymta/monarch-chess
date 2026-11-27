package account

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
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/items"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/store"
)

// DeletedName is shown instead of the display name of a soft-deleted account.
const DeletedName = "Tài khoản đã xoá"

// Summary maps a user row to its public summary. A soft-deleted account is
// anonymised: the id stays (so links resolve to "not found"), the name and
// avatar are replaced.
func Summary(u store.User) *monarchv1.UserSummary {
	s := FullSummary(u)
	if u.DeletedAt.Valid {
		s.DisplayName = DeletedName
		s.Avatar = Avatars[0]
		s.Role = monarchv1.Role_ROLE_PLAYER // do not reveal that it was staff
		s.Deleted = true
	}
	return s
}

// FullSummary maps a user row with the real name even when the account is
// soft-deleted (Deleted tells the console to label it). Only the admin console
// may use it.
func FullSummary(u store.User) *monarchv1.UserSummary {
	role := monarchv1.Role_ROLE_PLAYER
	switch principal.Role(u.Role) {
	case principal.RoleModerator:
		role = monarchv1.Role_ROLE_MODERATOR
	case principal.RoleAdmin:
		role = monarchv1.Role_ROLE_ADMIN
	}
	return &monarchv1.UserSummary{
		Id:          uuid.UUID(u.ID.Bytes).String(),
		DisplayName: u.DisplayName,
		Avatar:      u.Avatar,
		Role:        role,
		Deleted:     u.DeletedAt.Valid,
	}
}

// QueueReader reads the caller's matchmaking queue entry.
type QueueReader interface {
	// QueueState returns nil when the user is not queued.
	QueueState(ctx context.Context, userID uuid.UUID) (*monarchv1.QueueState, error)
}

// Service implements monarchv1connect.AccountServiceHandler.
type Service struct {
	monarchv1connect.UnimplementedAccountServiceHandler // embedded for forward compatibility
	pool                                                *pgxpool.Pool
	q                                                   *store.Queries
	log                                                 *slog.Logger
	now                                                 func() time.Time
	queue                                               QueueReader
}

var _ monarchv1connect.AccountServiceHandler = (*Service)(nil)

// NewService returns a Service; a nil log falls back to slog.Default.
func NewService(pool *pgxpool.Pool, q *store.Queries, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{pool: pool, q: q, log: log, now: func() time.Time { return time.Now().UTC() }}
}

// WithQueue lets GetMe report the caller's matchmaking queue entry.
func (s *Service) WithQueue(r QueueReader) *Service {
	s.queue = r
	return s
}

// WithClock replaces the clock used to pick the current season.
func (s *Service) WithClock(now func() time.Time) *Service {
	s.now = now
	return s
}

func (s *Service) internal(err error) error {
	s.log.Error("account service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func pgID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

// me builds the caller's full account view. Season progress fields are filled
// by the progression task.
func (s *Service) me(ctx context.Context, q *store.Queries, u store.User) (*monarchv1.Me, error) {
	defaults, err := q.ListDefaultItems(ctx)
	if err != nil {
		return nil, err
	}
	loadout := &monarchv1.Loadout{}
	for _, d := range defaults {
		switch d.Kind {
		case items.KindPieces3D:
			loadout.Pieces_3D = d.ID
		case items.KindPieces2D:
			loadout.Pieces_2D = d.ID
		case items.KindBoard:
			loadout.Board = d.ID
		case items.KindChatFrame:
			loadout.ChatFrame = d.ID
		case items.KindNameplate:
			loadout.Nameplate = d.ID
		}
	}
	if u.LoadoutPieces3d.Valid {
		loadout.Pieces_3D = u.LoadoutPieces3d.String
	}
	if u.LoadoutPieces2d.Valid {
		loadout.Pieces_2D = u.LoadoutPieces2d.String
	}
	if u.LoadoutBoard.Valid {
		loadout.Board = u.LoadoutBoard.String
	}
	if u.LoadoutChatFrame.Valid {
		loadout.ChatFrame = u.LoadoutChatFrame.String
	}
	if u.LoadoutNameplate.Valid {
		loadout.Nameplate = u.LoadoutNameplate.String
	}
	rows, err := q.ListUserRatings(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	ratings := ratingsWithDefaults(rows)
	m := &monarchv1.Me{
		User:          Summary(u),
		Email:         u.Email,
		EmailVerified: u.EmailVerifiedAt.Valid,
		Points:        u.Points,
		Loadout:       loadout,
		Ratings:       ratings,
		CreatedAt:     timestamppb.New(u.CreatedAt.Time),
		Appearance:    DecodeAppearance(u.AvatarAppearance),
	}
	if m.Progress, m.SeasonRanks, m.SeasonId, err = progression.Snapshot(ctx, q, u.ID.Bytes, s.now()); err != nil {
		return nil, err
	}
	if u.CurrentGameID.Valid {
		m.ActiveGameId = uuid.UUID(u.CurrentGameID.Bytes).String()
	}
	if s.queue != nil {
		qs, err := s.queue.QueueState(ctx, u.ID.Bytes)
		if err != nil {
			// The queue is advisory: do not fail GetMe over it.
			s.log.Warn("read queue state", "err", err)
		} else {
			m.Queue = qs
		}
	}
	return m, nil
}

// ratingsWithDefaults returns one entry per rating category (BULLET, BLITZ,
// RAPID order); categories without a row get the initial rating and 0 games.
func ratingsWithDefaults(rows []store.Rating) []*monarchv1.Rating {
	byCat := make(map[string]store.Rating, len(rows))
	for _, r := range rows {
		byCat[r.Category] = r
	}
	ratings := make([]*monarchv1.Rating, 0, len(rating.All))
	for _, c := range rating.All {
		r := &monarchv1.Rating{Category: categoryProto(c), Rating: rating.Initial}
		if row, ok := byCat[string(c)]; ok {
			r.Rating, r.Games = row.Rating, uint32(row.Games)
		}
		ratings = append(ratings, r)
	}
	return ratings
}

func categoryProto(c rating.Category) monarchv1.RatingCategory {
	switch c {
	case rating.Bullet:
		return monarchv1.RatingCategory_RATING_CATEGORY_BULLET
	case rating.Blitz:
		return monarchv1.RatingCategory_RATING_CATEGORY_BLITZ
	case rating.Rapid:
		return monarchv1.RatingCategory_RATING_CATEGORY_RAPID
	}
	return monarchv1.RatingCategory_RATING_CATEGORY_UNSPECIFIED
}

func (s *Service) caller(ctx context.Context) (uuid.UUID, error) {
	p, ok := principal.From(ctx)
	if !ok {
		return uuid.Nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	return p.UserID, nil
}

// GetMe returns the caller's own account.
func (s *Service) GetMe(ctx context.Context, _ *connect.Request[monarchv1.GetMeRequest]) (*connect.Response[monarchv1.GetMeResponse], error) {
	id, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	u, err := s.q.GetUserByID(ctx, pgID(id))
	if err != nil {
		return nil, s.internal(err)
	}
	m, err := s.me(ctx, s.q, u)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.GetMeResponse{Me: m}), nil
}

// SetLoadout equips owned items; an empty field resets that slot to the
// default item. Ownership is checked under the user's row lock so a concurrent
// revoke cannot leave an unowned item equipped.
func (s *Service) SetLoadout(ctx context.Context, req *connect.Request[monarchv1.SetLoadoutRequest]) (*connect.Response[monarchv1.SetLoadoutResponse], error) {
	id, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.q.WithTx(tx)
	if _, err := q.LockUser(ctx, pgID(id)); err != nil {
		return nil, s.internal(err)
	}
	l := req.Msg.GetLoadout()
	slots := []struct{ id, kind string }{
		{l.GetPieces_3D(), items.KindPieces3D},
		{l.GetPieces_2D(), items.KindPieces2D},
		{l.GetBoard(), items.KindBoard},
		{l.GetChatFrame(), items.KindChatFrame},
		{l.GetNameplate(), items.KindNameplate},
	}
	var set [5]pgtype.Text
	for i, sl := range slots {
		if sl.id == "" {
			continue
		}
		item, err := q.GetCatalogItem(ctx, sl.id)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, apperr.New(connect.CodeNotFound, apperr.MsgItemNotFound)
		}
		if err != nil {
			return nil, s.internal(err)
		}
		if item.Kind != sl.kind {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgItemWrongKind)
		}
		owned, err := items.OwnsItem(ctx, q, id, sl.id)
		if err != nil {
			return nil, s.internal(err)
		}
		if !owned {
			return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgItemNotOwned)
		}
		set[i] = pgtype.Text{String: sl.id, Valid: true}
	}
	if err := q.UpdateUserLoadout(ctx, store.UpdateUserLoadoutParams{Pieces3d: set[0], Pieces2d: set[1], Board: set[2], ChatFrame: set[3], Nameplate: set[4], ID: pgID(id)}); err != nil {
		return nil, s.internal(err)
	}
	u, err := q.GetUserByID(ctx, pgID(id))
	if err != nil {
		return nil, s.internal(err)
	}
	m, err := s.me(ctx, q, u)
	if err != nil {
		return nil, s.internal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.SetLoadoutResponse{Me: m}), nil
}

// UpdateProfile applies the non-empty display_name and avatar fields.
func (s *Service) UpdateProfile(ctx context.Context, req *connect.Request[monarchv1.UpdateProfileRequest]) (*connect.Response[monarchv1.UpdateProfileResponse], error) {
	id, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	u, err := s.q.GetUserByID(ctx, pgID(id))
	if err != nil {
		return nil, s.internal(err)
	}
	name, avatar := u.DisplayName, u.Avatar
	if v := req.Msg.DisplayName; v != "" {
		if name, err = NormalizeDisplayName(v); err != nil {
			return nil, err
		}
	}
	if v := req.Msg.Avatar; v != "" {
		if err := ValidateAvatar(v); err != nil {
			return nil, err
		}
		avatar = v
	}
	u, err = s.q.UpdateUserProfile(ctx, store.UpdateUserProfileParams{DisplayName: name, Avatar: avatar, ID: pgID(id)})
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	m, err := s.me(ctx, s.q, u)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.UpdateProfileResponse{Me: m}), nil
}

// SetAppearance stores the caller's avatar look. A soft-deleted account (zero
// rows updated) cannot write.
func (s *Service) SetAppearance(ctx context.Context, req *connect.Request[monarchv1.SetAppearanceRequest]) (*connect.Response[monarchv1.SetAppearanceResponse], error) {
	id, err := s.caller(ctx)
	if err != nil {
		return nil, err
	}
	b, err := EncodeAppearance(req.Msg.GetAppearance())
	if err != nil {
		return nil, err
	}
	n, err := s.q.SetUserAppearance(ctx, store.SetUserAppearanceParams{AvatarAppearance: b, ID: pgID(id)})
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	if n == 0 {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	}
	u, err := s.q.GetUserByID(ctx, pgID(id))
	if err != nil {
		return nil, s.internal(err)
	}
	m, err := s.me(ctx, s.q, u)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.SetAppearanceResponse{Me: m}), nil
}

// GetPublicProfile returns another player's public data (never the email).
func (s *Service) GetPublicProfile(ctx context.Context, req *connect.Request[monarchv1.GetPublicProfileRequest]) (*connect.Response[monarchv1.GetPublicProfileResponse], error) {
	notFound := apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	id, err := uuid.Parse(req.Msg.UserId)
	if err != nil {
		return nil, notFound
	}
	u, err := s.q.GetUserByID(ctx, pgID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, notFound
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if u.DeletedAt.Valid {
		return nil, notFound
	}
	prog, ranks, _, err := progression.Snapshot(ctx, s.q, id, s.now())
	if err != nil {
		return nil, s.internal(err)
	}
	rows, err := s.q.ListUserRatings(ctx, u.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	played, err := s.q.CountUserGames(ctx, store.CountUserGamesParams{
		UserID: u.ID, Status: pgtype.Text{String: "finished", Valid: true},
	})
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.GetPublicProfileResponse{Profile: &monarchv1.PublicProfile{
		User:        Summary(u),
		CreatedAt:   timestamppb.New(u.CreatedAt.Time),
		Progress:    prog,
		SeasonRanks: ranks,
		Ratings:     ratingsWithDefaults(rows),
		GamesPlayed: uint32(played),
		Appearance:  DecodeAppearance(u.AvatarAppearance),
	}}), nil
}

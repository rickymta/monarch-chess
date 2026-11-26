package account

import (
	"context"
	"errors"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
)

// Summary maps a user row to its public summary.
func Summary(u store.User) *monarchv1.UserSummary {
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
	}
}

// Service implements monarchv1connect.AccountServiceHandler.
type Service struct {
	monarchv1connect.UnimplementedAccountServiceHandler // SetLoadout needs the catalog (phase 2)
	q                                                   *store.Queries
	log                                                 *slog.Logger
}

var _ monarchv1connect.AccountServiceHandler = (*Service)(nil)

// NewService returns a Service; a nil log falls back to slog.Default.
func NewService(q *store.Queries, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{q: q, log: log}
}

func (s *Service) internal(err error) error {
	s.log.Error("account service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func pgID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func me(u store.User) *monarchv1.Me {
	return &monarchv1.Me{
		User:          Summary(u),
		Email:         u.Email,
		EmailVerified: u.EmailVerifiedAt.Valid,
		Points:        int64(u.Points),
		CreatedAt:     timestamppb.New(u.CreatedAt.Time),
	}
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
	return connect.NewResponse(&monarchv1.GetMeResponse{Me: me(u)}), nil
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
	return connect.NewResponse(&monarchv1.UpdateProfileResponse{Me: me(u)}), nil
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
	return connect.NewResponse(&monarchv1.GetPublicProfileResponse{Profile: &monarchv1.PublicProfile{
		User:      Summary(u),
		CreatedAt: timestamppb.New(u.CreatedAt.Time),
	}}), nil
}

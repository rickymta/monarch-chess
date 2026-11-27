package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/netip"
	"net/url"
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
	"monarch/backend/internal/platform/mail"
	"monarch/backend/internal/ratelimit"
	"monarch/backend/internal/store"
)

const (
	purposeVerify = "verify_email"
	purposeReset  = "reset_password"
	verifyTTL     = 24 * time.Hour
	resetTTL      = time.Hour
	mailTimeout   = 10 * time.Second

	msgNoSession       = "Không tìm thấy phiên."
	msgAlreadyVerified = "Email đã được xác minh."
)

// Disconnector closes realtime connections of revoked sessions. Failures are
// logged by the caller and never fail an RPC.
type Disconnector interface {
	DisconnectSession(ctx context.Context, sessionID uuid.UUID) error
	DisconnectUser(ctx context.Context, userID uuid.UUID) error
}

// ServiceDeps are the dependencies of Service.
type ServiceDeps struct {
	Pool         *pgxpool.Pool
	Queries      *store.Queries
	Sessions     *Sessions
	Mailer       mail.Sender
	PublicURL    string
	CookieSecure bool
	// TrustedProxies are the reverse-proxy CIDRs whose X-Forwarded-For is honoured.
	TrustedProxies []netip.Prefix
	Now            func() time.Time
	Log            *slog.Logger
	// Disconnector is optional (nil disables realtime disconnects).
	Disconnector Disconnector
}

// Service implements monarchv1connect.AuthServiceHandler.
type Service struct {
	monarchv1connect.UnimplementedAuthServiceHandler // Google login arrives in phase 5
	d                                                ServiceDeps
}

var _ monarchv1connect.AuthServiceHandler = (*Service)(nil)

// NewService returns a Service. Now and Log default to time.Now and slog.Default.
func NewService(d ServiceDeps) *Service {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{d: d}
}

func pgUser(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func (s *Service) disconnectSession(ctx context.Context, sessionID uuid.UUID) {
	if s.d.Disconnector == nil {
		return
	}
	if err := s.d.Disconnector.DisconnectSession(ctx, sessionID); err != nil {
		s.d.Log.Warn("disconnect session sockets", "session", sessionID, "err", err)
	}
}

func (s *Service) disconnectUser(ctx context.Context, userID uuid.UUID) {
	if s.d.Disconnector == nil {
		return
	}
	if err := s.d.Disconnector.DisconnectUser(ctx, userID); err != nil {
		s.d.Log.Warn("disconnect user sockets", "user", userID, "err", err)
	}
}

func (s *Service) internal(err error) error {
	s.d.Log.Error("auth service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

// isNative reports whether the request comes from a non-browser client:
// browsers always send Origin on Connect (POST) requests.
func isNative(h interface{ Get(string) string }) bool { return h.Get("Origin") == "" }

// withTx runs fn in a transaction, rolling back on error.
func (s *Service) withTx(ctx context.Context, fn func(q *store.Queries) error) error {
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(s.d.Queries.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// issueToken stores a fresh single-use email token and returns the raw value.
func (s *Service) issueToken(ctx context.Context, q *store.Queries, userID uuid.UUID, purpose string, ttl time.Duration) (string, error) {
	raw, hash, err := NewToken()
	if err != nil {
		return "", err
	}
	now := s.d.Now()
	if err := q.InvalidateEmailTokens(ctx, store.InvalidateEmailTokensParams{
		At: pgTime(now), UserID: pgUser(userID), Purpose: purpose,
	}); err != nil {
		return "", err
	}
	err = q.CreateEmailToken(ctx, store.CreateEmailTokenParams{
		TokenHash: hash, UserID: pgUser(userID), Purpose: purpose, ExpiresAt: pgTime(now.Add(ttl)),
	})
	return raw, err
}

// send delivers m after the DB work committed; failures are logged only.
func (s *Service) send(ctx context.Context, m mail.Message) {
	ctx, cancel := context.WithTimeout(ctx, mailTimeout)
	defer cancel()
	if err := s.d.Mailer.Send(ctx, m); err != nil {
		s.d.Log.Error("send email", "to", m.To, "err", err)
	}
}

func (s *Service) link(path, token string) string {
	return s.d.PublicURL + path + "?token=" + url.QueryEscape(token)
}

func (s *Service) newSession(ctx context.Context, sessions *Sessions, userID uuid.UUID, scope Scope, req connect.AnyRequest) (string, error) {
	raw, _, err := sessions.Create(ctx, userID, scope, req.Header().Get("User-Agent"), ratelimit.ClientIP(req.Peer().Addr, req.Header(), s.d.TrustedProxies))
	return raw, err
}

func (s *Service) Register(ctx context.Context, req *connect.Request[monarchv1.RegisterRequest]) (*connect.Response[monarchv1.RegisterResponse], error) {
	email, err := account.NormalizeEmail(req.Msg.Email)
	if err != nil {
		return nil, err
	}
	if err := account.ValidatePassword(req.Msg.Password); err != nil {
		return nil, err
	}
	name, err := account.NormalizeDisplayName(req.Msg.DisplayName)
	if err != nil {
		return nil, err
	}
	hash, err := HashPassword(req.Msg.Password)
	if err != nil {
		return nil, s.internal(err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, s.internal(err)
	}

	var user store.User
	var rawSession, rawVerify string
	err = s.withTx(ctx, func(q *store.Queries) (err error) {
		user, err = q.CreateUser(ctx, store.CreateUserParams{
			ID: pgUser(id), Email: email, PasswordHash: pgtype.Text{String: hash, Valid: true},
			DisplayName: name, Role: string(RolePlayer), Avatar: "pawn",
		})
		if err != nil {
			return err
		}
		if rawVerify, err = s.issueToken(ctx, q, id, purposeVerify, verifyTTL); err != nil {
			return err
		}
		rawSession, err = s.newSession(ctx, NewSessions(q, s.d.Now), id, ScopePlayer, req)
		return err
	})
	if err != nil {
		return nil, apperr.FromDB(err)
	}

	msg := mail.VerifyEmail(user.DisplayName, s.link("/xac-minh-email", rawVerify))
	msg.To = user.Email
	s.send(ctx, msg)

	res := connect.NewResponse(&monarchv1.RegisterResponse{User: account.Summary(user)})
	res.Header().Add("Set-Cookie", SessionCookie(ScopePlayer, rawSession, s.d.CookieSecure).String())
	if isNative(req.Header()) {
		res.Msg.SessionToken = rawSession
	}
	return res, nil
}

func (s *Service) Login(ctx context.Context, req *connect.Request[monarchv1.LoginRequest]) (*connect.Response[monarchv1.LoginResponse], error) {
	bad := func() error { return apperr.New(connect.CodeUnauthenticated, apperr.MsgBadCredentials) }
	email, err := account.NormalizeEmail(req.Msg.Email)
	if err != nil {
		DummyCheck(req.Msg.Password)
		return nil, bad()
	}
	user, err := s.d.Queries.GetUserByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		DummyCheck(req.Msg.Password)
		return nil, bad()
	}
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	if user.DeletedAt.Valid {
		DummyCheck(req.Msg.Password) // a soft-deleted account looks unknown
		return nil, bad()
	}
	if !user.PasswordHash.Valid {
		DummyCheck(req.Msg.Password) // e.g. Google-only account
		return nil, bad()
	}
	ok, err := CheckPassword(user.PasswordHash.String, req.Msg.Password)
	if err != nil {
		return nil, s.internal(err)
	}
	if !ok {
		return nil, bad()
	}
	if user.BannedUntil.Valid {
		until := user.BannedUntil.Time
		if user.BannedUntil.InfinityModifier == pgtype.Infinity {
			until = apperr.Permanent
		}
		if until.After(s.d.Now()) {
			return nil, apperr.Banned(until, user.BanReason.String)
		}
	}
	scope := RequestScope(monarchv1connect.AuthServiceLoginProcedure, req.Header())
	if scope == ScopeAdmin && Role(user.Role) != RoleModerator && Role(user.Role) != RoleAdmin {
		return nil, apperr.New(connect.CodePermissionDenied, apperr.MsgStaffOnly)
	}
	raw, err := s.newSession(ctx, s.d.Sessions, user.ID.Bytes, scope, req)
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	res := connect.NewResponse(&monarchv1.LoginResponse{User: account.Summary(user)})
	res.Header().Add("Set-Cookie", SessionCookie(scope, raw, s.d.CookieSecure).String())
	if isNative(req.Header()) {
		res.Msg.SessionToken = raw
	}
	return res, nil
}

func (s *Service) Logout(ctx context.Context, req *connect.Request[monarchv1.LogoutRequest]) (*connect.Response[monarchv1.LogoutResponse], error) {
	if p, ok := PrincipalFrom(ctx); ok {
		if err := s.d.Sessions.Revoke(ctx, p.UserID, p.SessionID); err != nil && !errors.Is(err, ErrNoSession) {
			return nil, apperr.FromDB(err)
		}
		s.disconnectSession(ctx, p.SessionID)
	}
	res := connect.NewResponse(&monarchv1.LogoutResponse{})
	res.Header().Add("Set-Cookie", ClearSessionCookie(RequestScope(monarchv1connect.AuthServiceLogoutProcedure, req.Header()), s.d.CookieSecure).String())
	return res, nil
}

func badLink() error { return apperr.New(connect.CodeInvalidArgument, apperr.MsgBadLink) }

func (s *Service) VerifyEmail(ctx context.Context, req *connect.Request[monarchv1.VerifyEmailRequest]) (*connect.Response[monarchv1.VerifyEmailResponse], error) {
	err := s.withTx(ctx, func(q *store.Queries) error {
		uid, err := q.ConsumeEmailToken(ctx, store.ConsumeEmailTokenParams{
			Now: pgTime(s.d.Now()), TokenHash: HashToken(req.Msg.Token), Purpose: purposeVerify,
		})
		if err != nil {
			return err
		}
		return s.markVerified(ctx, q, uid)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, badLink()
	}
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	return connect.NewResponse(&monarchv1.VerifyEmailResponse{}), nil
}

// markVerified sets email_verified_at unless it is already set.
func (s *Service) markVerified(ctx context.Context, q *store.Queries, uid pgtype.UUID) error {
	u, err := q.GetUserByID(ctx, uid)
	if err != nil {
		return err
	}
	if u.EmailVerifiedAt.Valid {
		return nil
	}
	return q.MarkEmailVerified(ctx, store.MarkEmailVerifiedParams{At: pgTime(s.d.Now()), ID: uid})
}

func (s *Service) ResendVerificationEmail(ctx context.Context, _ *connect.Request[monarchv1.ResendVerificationEmailRequest]) (*connect.Response[monarchv1.ResendVerificationEmailResponse], error) {
	p, ok := PrincipalFrom(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	user, err := s.d.Queries.GetUserByID(ctx, pgUser(p.UserID))
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	if user.EmailVerifiedAt.Valid {
		return nil, apperr.New(connect.CodeFailedPrecondition, msgAlreadyVerified)
	}
	var raw string
	err = s.withTx(ctx, func(q *store.Queries) (err error) {
		raw, err = s.issueToken(ctx, q, p.UserID, purposeVerify, verifyTTL)
		return err
	})
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	msg := mail.VerifyEmail(user.DisplayName, s.link("/xac-minh-email", raw))
	msg.To = user.Email
	s.send(ctx, msg)
	return connect.NewResponse(&monarchv1.ResendVerificationEmailResponse{}), nil
}

func (s *Service) RequestPasswordReset(ctx context.Context, req *connect.Request[monarchv1.RequestPasswordResetRequest]) (*connect.Response[monarchv1.RequestPasswordResetResponse], error) {
	email, err := account.NormalizeEmail(req.Msg.Email)
	if err != nil {
		return nil, err
	}
	res := connect.NewResponse(&monarchv1.RequestPasswordResetResponse{})
	user, err := s.d.Queries.GetUserByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		return res, nil // never reveal whether the email exists
	}
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	if user.DeletedAt.Valid {
		return res, nil // same answer as an unknown email
	}
	var raw string
	err = s.withTx(ctx, func(q *store.Queries) (err error) {
		raw, err = s.issueToken(ctx, q, user.ID.Bytes, purposeReset, resetTTL)
		return err
	})
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	msg := mail.ResetPassword(user.DisplayName, s.link("/dat-lai-mat-khau", raw))
	msg.To = user.Email
	s.send(ctx, msg)
	return res, nil
}

func (s *Service) ResetPassword(ctx context.Context, req *connect.Request[monarchv1.ResetPasswordRequest]) (*connect.Response[monarchv1.ResetPasswordResponse], error) {
	if err := account.ValidatePassword(req.Msg.NewPassword); err != nil {
		return nil, err
	}
	hash, err := HashPassword(req.Msg.NewPassword)
	if err != nil {
		return nil, s.internal(err)
	}
	var resetUser pgtype.UUID
	err = s.withTx(ctx, func(q *store.Queries) error {
		uid, err := q.ConsumeEmailToken(ctx, store.ConsumeEmailTokenParams{
			Now: pgTime(s.d.Now()), TokenHash: HashToken(req.Msg.Token), Purpose: purposeReset,
		})
		if err != nil {
			return err
		}
		if u, err := q.GetUserByID(ctx, uid); err != nil {
			return err
		} else if u.DeletedAt.Valid {
			return pgx.ErrNoRows // a deleted account cannot be reset
		}
		resetUser = uid
		if err := q.SetUserPassword(ctx, store.SetUserPasswordParams{
			PasswordHash: pgtype.Text{String: hash, Valid: true}, ID: uid,
		}); err != nil {
			return err
		}
		if err := NewSessions(q, s.d.Now).RevokeAll(ctx, uid.Bytes, nil); err != nil {
			return err
		}
		return s.markVerified(ctx, q, uid) // receiving the mail proves ownership
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, badLink()
	}
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	s.disconnectUser(ctx, resetUser.Bytes) // after commit: every session was revoked
	return connect.NewResponse(&monarchv1.ResetPasswordResponse{}), nil
}

func (s *Service) ListSessions(ctx context.Context, _ *connect.Request[monarchv1.ListSessionsRequest]) (*connect.Response[monarchv1.ListSessionsResponse], error) {
	p, ok := PrincipalFrom(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	rows, err := s.d.Sessions.List(ctx, p.UserID)
	if err != nil {
		return nil, apperr.FromDB(err)
	}
	out := make([]*monarchv1.SessionInfo, 0, len(rows))
	for _, r := range rows {
		ip := ""
		if r.Ip != nil {
			ip = r.Ip.String()
		}
		out = append(out, &monarchv1.SessionInfo{
			Id:         uuid.UUID(r.ID.Bytes).String(),
			UserAgent:  r.UserAgent,
			Ip:         ip,
			Current:    r.ID.Bytes == p.SessionID,
			CreatedAt:  timestamppb.New(r.CreatedAt.Time),
			LastSeenAt: timestamppb.New(r.LastSeenAt.Time),
		})
	}
	return connect.NewResponse(&monarchv1.ListSessionsResponse{Sessions: out}), nil
}

func (s *Service) RevokeSession(ctx context.Context, req *connect.Request[monarchv1.RevokeSessionRequest]) (*connect.Response[monarchv1.RevokeSessionResponse], error) {
	p, ok := PrincipalFrom(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	sid, err := uuid.Parse(req.Msg.SessionId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, msgNoSession)
	}
	if err := s.d.Sessions.Revoke(ctx, p.UserID, sid); err != nil {
		if errors.Is(err, ErrNoSession) {
			return nil, apperr.New(connect.CodeNotFound, msgNoSession)
		}
		return nil, apperr.FromDB(err)
	}
	s.disconnectSession(ctx, sid)
	return connect.NewResponse(&monarchv1.RevokeSessionResponse{}), nil
}

package auth

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
)

// PublicProcedures lists RPCs callable without logging in.
var PublicProcedures = map[string]bool{
	monarchv1connect.AuthServiceRegisterProcedure: true,
	monarchv1connect.AuthServiceLoginProcedure:    true,
	// Logout must clear the cookie even when it is stale, revoked or banned.
	monarchv1connect.AuthServiceLogoutProcedure:                true,
	monarchv1connect.AuthServiceVerifyEmailProcedure:           true,
	monarchv1connect.AuthServiceRequestPasswordResetProcedure:  true,
	monarchv1connect.AuthServiceResetPasswordProcedure:         true,
	monarchv1connect.AuthServiceStartGoogleLoginProcedure:      true,
	monarchv1connect.AuthServiceCompleteGoogleLoginProcedure:   true,
	monarchv1connect.AccountServiceGetPublicProfileProcedure:   true,
	monarchv1connect.ShopServiceListCatalogProcedure:           true,
	monarchv1connect.SeasonServiceGetCurrentSeasonProcedure:    true,
	monarchv1connect.LeaderboardServiceGetLeaderboardProcedure: true,
	// Guests get a guest ticket; a valid cookie still yields a user ticket.
	monarchv1connect.RealtimeServiceIssueTicketProcedure:   true,
	monarchv1connect.SystemServiceGetSystemStatusProcedure: true,
	// Guests may watch live games.
	monarchv1connect.GameServiceGetGameProcedure:       true,
	monarchv1connect.GameServiceListLiveGamesProcedure: true,
	monarchv1connect.GameServiceWatchGameProcedure:     true,
	monarchv1connect.GameServiceUnwatchGameProcedure:   true,
	// Guests may read and follow the lobby chat (sending needs a login).
	monarchv1connect.ChatServiceListMessagesProcedure:       true,
	monarchv1connect.ChatServiceSubscribeChannelProcedure:   true,
	monarchv1connect.ChatServiceUnsubscribeChannelProcedure: true,
}

// NewInterceptor authenticates requests via the session cookie or a Bearer
// token. Public procedures never fail authentication (a stale cookie or ban
// must not break them) but still receive the Principal when the token is valid.
func NewInterceptor(s *Sessions, public map[string]bool, secure bool) connect.Interceptor {
	return &interceptor{s: s, public: public, secure: secure}
}

type interceptor struct {
	s      *Sessions
	public map[string]bool
	secure bool
}

// tokenFrom returns the raw token and whether it came from the cookie. The
// cookie is the one of scope; the other app's cookie is ignored.
func tokenFrom(h http.Header, scope principal.Scope) (string, bool) {
	if a := h.Get("Authorization"); len(a) > 7 && strings.EqualFold(a[:7], "bearer ") {
		return strings.TrimSpace(a[7:]), false
	}
	if c, err := (&http.Request{Header: h}).Cookie(CookieNameFor(scope)); err == nil {
		return c.Value, true
	}
	return "", false
}

// authenticate returns the enriched context and, when the cookie's lifetime
// slid, the refreshed cookie to send back (nil otherwise).
func (i *interceptor) authenticate(ctx context.Context, procedure string, h http.Header) (context.Context, *http.Cookie, error) {
	isPublic := i.public[procedure]
	scope := RequestScope(procedure, h)
	// An admin session only serves Admin* RPCs and the allow-listed ones.
	if scope == principal.ScopeAdmin && !strings.HasPrefix(procedure, adminProcedurePrefix) && !AdminScopeProcedures[procedure] {
		if isPublic {
			return ctx, nil, nil
		}
		return ctx, nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	raw, fromCookie := tokenFrom(h, scope)
	if raw == "" {
		if isPublic {
			return ctx, nil, nil
		}
		return ctx, nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	p, touched, err := i.s.Authenticate(ctx, raw)
	if err == nil && p.Scope != scope {
		err = ErrNoSession // a session of the other app counts as none
	}
	if err != nil {
		if isPublic {
			return ctx, nil, nil
		}
		var be *BanError
		switch {
		case errors.As(err, &be):
			return ctx, nil, apperr.Banned(be.Until, be.Reason)
		case errors.Is(err, ErrNoSession):
			return ctx, nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
		default:
			return ctx, nil, apperr.FromDB(err)
		}
	}
	var refreshed *http.Cookie
	if touched && fromCookie {
		refreshed = SessionCookie(scope, raw, i.secure)
	}
	return WithPrincipal(ctx, p), refreshed, nil
}

// setsSessionCookie reports whether h already carries a Set-Cookie named name
// (e.g. Login issuing a new one, Logout clearing it).
func setsSessionCookie(h http.Header, name string) bool {
	for _, c := range (&http.Response{Header: h}).Cookies() {
		if c.Name == name {
			return true
		}
	}
	return false
}

func setCookieOnError(err error, c *http.Cookie) {
	var ce *connect.Error
	// Errors must be per-request (never a shared package-level *connect.Error):
	// the session token is written into their metadata.
	if errors.As(err, &ce) && !setsSessionCookie(ce.Meta(), c.Name) {
		ce.Meta().Add("Set-Cookie", c.String())
	}
}

func (i *interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		ctx, c, err := i.authenticate(ctx, req.Spec().Procedure, req.Header())
		if err != nil {
			return nil, err
		}
		resp, err := next(ctx, req)
		if c != nil {
			if err != nil {
				setCookieOnError(err, c)
			} else if resp != nil && !setsSessionCookie(resp.Header(), c.Name) {
				resp.Header().Add("Set-Cookie", c.String())
			}
		}
		return resp, err
	}
}

func (i *interceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

func (i *interceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		ctx, c, err := i.authenticate(ctx, conn.Spec().Procedure, conn.RequestHeader())
		if err != nil {
			return err
		}
		if c != nil {
			conn.ResponseHeader().Add("Set-Cookie", c.String())
		}
		return next(ctx, conn)
	}
}

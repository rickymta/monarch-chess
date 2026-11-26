package auth

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
)

// PublicProcedures lists RPCs callable without logging in.
var PublicProcedures = map[string]bool{
	monarchv1connect.AuthServiceRegisterProcedure:             true,
	monarchv1connect.AuthServiceLoginProcedure:                true,
	monarchv1connect.AuthServiceVerifyEmailProcedure:          true,
	monarchv1connect.AuthServiceRequestPasswordResetProcedure: true,
	monarchv1connect.AuthServiceResetPasswordProcedure:        true,
	monarchv1connect.AuthServiceStartGoogleLoginProcedure:     true,
	monarchv1connect.AuthServiceCompleteGoogleLoginProcedure:  true,
	monarchv1connect.AccountServiceGetPublicProfileProcedure:  true,
}

// NewInterceptor authenticates requests via the session cookie or a Bearer
// token. Public procedures never fail authentication (a stale cookie or ban
// must not break them) but still receive the Principal when the token is valid.
func NewInterceptor(s *Sessions, public map[string]bool) connect.Interceptor {
	return &interceptor{s: s, public: public}
}

type interceptor struct {
	s      *Sessions
	public map[string]bool
}

func tokenFrom(h http.Header) string {
	if a := h.Get("Authorization"); len(a) > 7 && strings.EqualFold(a[:7], "bearer ") {
		return strings.TrimSpace(a[7:])
	}
	if c, err := (&http.Request{Header: h}).Cookie(CookieName); err == nil {
		return c.Value
	}
	return ""
}

func (i *interceptor) authenticate(ctx context.Context, procedure string, h http.Header) (context.Context, error) {
	isPublic := i.public[procedure]
	raw := tokenFrom(h)
	if raw == "" {
		if isPublic {
			return ctx, nil
		}
		return ctx, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	p, err := i.s.Authenticate(ctx, raw)
	if err != nil {
		if isPublic {
			return ctx, nil
		}
		var be *BanError
		switch {
		case errors.As(err, &be):
			return ctx, apperr.Banned(be.Until, be.Reason)
		case errors.Is(err, ErrNoSession):
			return ctx, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
		default:
			return ctx, apperr.FromDB(err)
		}
	}
	return WithPrincipal(ctx, p), nil
}

func (i *interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		ctx, err := i.authenticate(ctx, req.Spec().Procedure, req.Header())
		if err != nil {
			return nil, err
		}
		return next(ctx, req)
	}
}

func (i *interceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

func (i *interceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		ctx, err := i.authenticate(ctx, conn.Spec().Procedure, conn.RequestHeader())
		if err != nil {
			return err
		}
		return next(ctx, conn)
	}
}

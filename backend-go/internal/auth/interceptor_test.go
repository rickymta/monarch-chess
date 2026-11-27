package auth_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/auth"
)

type stubAccount struct {
	monarchv1connect.UnimplementedAccountServiceHandler
	got   *auth.Principal
	calls int
	// cookie, when set, is emitted by the handler itself (Login/Logout style).
	cookie *http.Cookie
	fail   bool
}

func (s *stubAccount) GetMe(ctx context.Context, _ *connect.Request[monarchv1.GetMeRequest]) (*connect.Response[monarchv1.GetMeResponse], error) {
	s.calls++
	if p, ok := auth.PrincipalFrom(ctx); ok {
		s.got = &p
	} else {
		s.got = nil
	}
	if s.fail {
		e := connect.NewError(connect.CodeInternal, errors.New("boom"))
		if s.cookie != nil {
			e.Meta().Add("Set-Cookie", s.cookie.String())
		}
		return nil, e
	}
	resp := connect.NewResponse(&monarchv1.GetMeResponse{})
	if s.cookie != nil {
		resp.Header().Add("Set-Cookie", s.cookie.String())
	}
	return resp, nil
}

func TestInterceptor(t *testing.T) {
	env, s, _, uid := setup(t)
	ctx := context.Background()
	raw, sid, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	if err != nil {
		t.Fatal(err)
	}

	run := func(public map[string]bool, token string, cookie bool) (*stubAccount, error) {
		stub := &stubAccount{}
		mux := http.NewServeMux()
		mux.Handle(monarchv1connect.NewAccountServiceHandler(stub, connect.WithInterceptors(auth.NewInterceptor(s, public, false))))
		srv := httptest.NewServer(mux)
		defer srv.Close()
		var opts []connect.ClientOption
		client := monarchv1connect.NewAccountServiceClient(srv.Client(), srv.URL, opts...)
		req := connect.NewRequest(&monarchv1.GetMeRequest{})
		if token != "" {
			if cookie {
				req.Header().Set("Cookie", auth.CookieName+"="+token)
			} else {
				req.Header().Set("Authorization", "Bearer "+token)
			}
		}
		_, err := client.GetMe(ctx, req)
		return stub, err
	}

	t.Run("no token", func(t *testing.T) {
		stub, err := run(auth.PublicProcedures, "", false)
		if connect.CodeOf(err) != connect.CodeUnauthenticated || stub.calls != 0 {
			t.Fatalf("err = %v calls=%d", err, stub.calls)
		}
		var ce *connect.Error
		if !errors.As(err, &ce) || ce.Message() != apperr.MsgLoginRequired {
			t.Fatalf("msg: %v", err)
		}
	})
	t.Run("bad token", func(t *testing.T) {
		_, err := run(auth.PublicProcedures, "nope", false)
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("bearer", func(t *testing.T) {
		stub, err := run(auth.PublicProcedures, raw, false)
		if err != nil || stub.got == nil || stub.got.UserID != uid || stub.got.SessionID != sid {
			t.Fatalf("err=%v got=%+v", err, stub.got)
		}
	})
	t.Run("cookie", func(t *testing.T) {
		stub, err := run(auth.PublicProcedures, raw, true)
		if err != nil || stub.got == nil || stub.got.UserID != uid {
			t.Fatalf("err=%v got=%+v", err, stub.got)
		}
	})
	t.Run("public no token", func(t *testing.T) {
		pub := map[string]bool{monarchv1connect.AccountServiceGetMeProcedure: true}
		stub, err := run(pub, "", false)
		if err != nil || stub.calls != 1 || stub.got != nil {
			t.Fatalf("err=%v calls=%d got=%v", err, stub.calls, stub.got)
		}
	})
	t.Run("public with token attaches principal", func(t *testing.T) {
		pub := map[string]bool{monarchv1connect.AccountServiceGetMeProcedure: true}
		stub, err := run(pub, raw, false)
		if err != nil || stub.got == nil {
			t.Fatalf("err=%v got=%v", err, stub.got)
		}
	})
	t.Run("banned", func(t *testing.T) {
		if _, err := env.Pool.Exec(ctx, `UPDATE users SET banned_until='infinity', ban_reason='spam' WHERE id=$1`, uid); err != nil {
			t.Fatal(err)
		}
		_, err := run(auth.PublicProcedures, raw, false)
		var ce *connect.Error
		if !errors.As(err, &ce) || ce.Code() != connect.CodePermissionDenied || ce.Message() != apperr.Banned(apperr.Permanent, "spam").Message() {
			t.Fatalf("err = %v", err)
		}
		// Public procedures must not be blocked by a ban.
		pub := map[string]bool{monarchv1connect.AccountServiceGetMeProcedure: true}
		stub, err := run(pub, raw, false)
		if err != nil || stub.calls != 1 || stub.got != nil {
			t.Fatalf("public err=%v calls=%d got=%v", err, stub.calls, stub.got)
		}
	})
}

func TestInterceptorSlidingCookie(t *testing.T) {
	_, s, clk, uid := setup(t)
	ctx := context.Background()
	raw, _, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle(monarchv1connect.NewAccountServiceHandler(&stubAccount{}, connect.WithInterceptors(auth.NewInterceptor(s, auth.PublicProcedures, true))))
	srv := httptest.NewServer(mux)
	defer srv.Close()
	client := monarchv1connect.NewAccountServiceClient(srv.Client(), srv.URL)

	call := func(cookie bool) string {
		req := connect.NewRequest(&monarchv1.GetMeRequest{})
		if cookie {
			req.Header().Set("Cookie", auth.CookieName+"="+raw)
		} else {
			req.Header().Set("Authorization", "Bearer "+raw)
		}
		resp, err := client.GetMe(ctx, req)
		if err != nil {
			t.Fatal(err)
		}
		return resp.Header().Get("Set-Cookie")
	}

	if c := call(true); c != "" {
		t.Fatalf("fresh session got cookie %q", c)
	}
	clk.advance(6 * time.Minute)
	c := call(true)
	for _, want := range []string{auth.CookieName + "=" + raw, "Max-Age=2592000", "HttpOnly", "SameSite=Lax", "Path=/", "Secure"} {
		if !strings.Contains(c, want) {
			t.Fatalf("Set-Cookie %q missing %q", c, want)
		}
	}
	if c := call(true); c != "" {
		t.Fatalf("second call got cookie %q", c)
	}
	// A bearer call that slides the session still never gets a cookie.
	clk.advance(6 * time.Minute)
	if c := call(false); c != "" {
		t.Fatalf("bearer got cookie %q", c)
	}
}

func TestInterceptorKeepsHandlerSessionCookie(t *testing.T) {
	cases := map[string]*http.Cookie{
		"login":  auth.SessionCookie(auth.ScopePlayer, "new-token", true),
		"logout": auth.ClearSessionCookie(auth.ScopePlayer, true),
	}
	for name, hc := range cases {
		for _, fail := range []bool{false, true} {
			t.Run(name, func(t *testing.T) {
				_, s, clk, uid := setup(t)
				ctx := context.Background()
				raw, _, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
				if err != nil {
					t.Fatal(err)
				}
				clk.advance(6 * time.Minute) // refresh would normally be due
				mux := http.NewServeMux()
				mux.Handle(monarchv1connect.NewAccountServiceHandler(&stubAccount{cookie: hc, fail: fail},
					connect.WithInterceptors(auth.NewInterceptor(s, auth.PublicProcedures, true))))
				srv := httptest.NewServer(mux)
				defer srv.Close()
				req := connect.NewRequest(&monarchv1.GetMeRequest{})
				req.Header().Set("Cookie", auth.CookieName+"="+raw)
				resp, err := monarchv1connect.NewAccountServiceClient(srv.Client(), srv.URL).GetMe(ctx, req)
				var got []string
				if fail {
					var ce *connect.Error
					if !errors.As(err, &ce) {
						t.Fatalf("err = %v", err)
					}
					got = ce.Meta().Values("Set-Cookie")
				} else {
					if err != nil {
						t.Fatal(err)
					}
					got = resp.Header().Values("Set-Cookie")
				}
				if len(got) != 1 || got[0] != hc.String() {
					t.Fatalf("fail=%v Set-Cookie = %q, want only %q", fail, got, hc.String())
				}
			})
		}
	}
}

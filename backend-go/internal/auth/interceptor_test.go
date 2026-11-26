package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
)

type stubAccount struct {
	monarchv1connect.UnimplementedAccountServiceHandler
	got   *Principal
	calls int
}

func (s *stubAccount) GetMe(ctx context.Context, _ *connect.Request[monarchv1.GetMeRequest]) (*connect.Response[monarchv1.GetMeResponse], error) {
	s.calls++
	if p, ok := PrincipalFrom(ctx); ok {
		s.got = &p
	} else {
		s.got = nil
	}
	return connect.NewResponse(&monarchv1.GetMeResponse{}), nil
}

func TestInterceptor(t *testing.T) {
	env, s, _, uid := setup(t)
	ctx := context.Background()
	raw, sid, err := s.Create(ctx, uid, "ua", "")
	if err != nil {
		t.Fatal(err)
	}

	run := func(public map[string]bool, token string, cookie bool) (*stubAccount, error) {
		stub := &stubAccount{}
		mux := http.NewServeMux()
		mux.Handle(monarchv1connect.NewAccountServiceHandler(stub, connect.WithInterceptors(NewInterceptor(s, public))))
		srv := httptest.NewServer(mux)
		defer srv.Close()
		var opts []connect.ClientOption
		client := monarchv1connect.NewAccountServiceClient(srv.Client(), srv.URL, opts...)
		req := connect.NewRequest(&monarchv1.GetMeRequest{})
		if token != "" {
			if cookie {
				req.Header().Set("Cookie", CookieName+"="+token)
			} else {
				req.Header().Set("Authorization", "Bearer "+token)
			}
		}
		_, err := client.GetMe(ctx, req)
		return stub, err
	}

	t.Run("no token", func(t *testing.T) {
		stub, err := run(PublicProcedures, "", false)
		if connect.CodeOf(err) != connect.CodeUnauthenticated || stub.calls != 0 {
			t.Fatalf("err = %v calls=%d", err, stub.calls)
		}
		var ce *connect.Error
		if !errors.As(err, &ce) || ce.Message() != apperr.MsgLoginRequired {
			t.Fatalf("msg: %v", err)
		}
	})
	t.Run("bad token", func(t *testing.T) {
		_, err := run(PublicProcedures, "nope", false)
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("bearer", func(t *testing.T) {
		stub, err := run(PublicProcedures, raw, false)
		if err != nil || stub.got == nil || stub.got.UserID != uid || stub.got.SessionID != sid {
			t.Fatalf("err=%v got=%+v", err, stub.got)
		}
	})
	t.Run("cookie", func(t *testing.T) {
		stub, err := run(PublicProcedures, raw, true)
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
		_, err := run(PublicProcedures, raw, false)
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

package ratelimit_test

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"strconv"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/testenv"
)

type originRT struct{}

func (originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", testenv.BrowserOrigin)
	return http.DefaultTransport.RoundTrip(r)
}

func TestLoginRateLimitedByEmail(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t), testenv.WithRateLimit())
	jar, _ := cookiejar.New(nil)
	c := monarchv1connect.NewAuthServiceClient(&http.Client{Jar: jar, Transport: originRT{}}, a.URL)
	for i := 1; i <= 6; i++ {
		_, err := c.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{
			Email: " Victim@Example.com ", Password: "wrong password",
		}))
		if i < 6 {
			if connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Fatalf("attempt %d: code = %v (%v)", i, connect.CodeOf(err), err)
			}
			continue
		}
		var ce *connect.Error
		if !asConnect(err, &ce) || ce.Code() != connect.CodeResourceExhausted {
			t.Fatalf("attempt 6: %v", err)
		}
		if n, e := strconv.Atoi(ce.Meta().Get("Retry-After")); e != nil || n < 1 {
			t.Fatalf("Retry-After = %q", ce.Meta().Get("Retry-After"))
		}
	}
}

func asConnect(err error, ce **connect.Error) bool {
	e, ok := err.(*connect.Error)
	*ce = e
	return ok
}

func TestPreAuthLimitBeforeAuth(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t), testenv.WithRateLimit(), testenv.WithPreAuthLimit(3))
	c := monarchv1connect.NewAuthServiceClient(&http.Client{Transport: originRT{}}, a.URL)
	for i := 1; i <= 4; i++ {
		_, err := c.ListSessions(context.Background(), connect.NewRequest(&monarchv1.ListSessionsRequest{}))
		want := connect.CodeUnauthenticated
		if i == 4 {
			want = connect.CodeResourceExhausted
		}
		if connect.CodeOf(err) != want {
			t.Fatalf("call %d: code = %v (%v), want %v", i, connect.CodeOf(err), err, want)
		}
	}
}

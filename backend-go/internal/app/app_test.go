package app_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/app"
	"monarch/backend/internal/platform/mail"
	"monarch/backend/internal/testenv"
)

const origin = "http://app.test"

type originRT struct{ next http.RoundTripper }

func (o originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", origin)
	return o.next.RoundTrip(r)
}

func newApp(t *testing.T) *app.App {
	t.Helper()
	env := testenv.New(t)
	a, err := app.New(app.Options{
		Pool: env.Pool, Redis: env.Redis, Mailer: &mail.Fake{},
		PublicOrigins: []string{origin}, PublicURL: origin,
		TrustedProxies: []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8")},
		// Now and Log deliberately nil: they must default.
	})
	if err != nil {
		t.Fatalf("app.New: %v", err)
	}
	return a
}

func TestNewDefaultsClockAndLog(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := newApp(t)
	srv := httptest.NewServer(a.Handler)
	t.Cleanup(srv.Close)

	jar, _ := cookiejar.New(nil)
	hc := &http.Client{Jar: jar, Transport: originRT{http.DefaultTransport}}
	authc := monarchv1connect.NewAuthServiceClient(hc, srv.URL)
	if _, err := authc.Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
		Email: "defaults@example.com", Password: "correct horse", DisplayName: "Defaults",
	})); err != nil {
		t.Fatalf("register: %v", err)
	}
	acc := monarchv1connect.NewAccountServiceClient(hc, srv.URL)
	if _, err := acc.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{})); err != nil {
		t.Fatalf("get me with fresh session cookie: %v", err)
	}
}

func TestRunStopsOnCancel(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	a, err := app.New(app.Options{
		Pool: env.Pool, Redis: env.Redis, Mailer: &mail.Fake{},
		PublicOrigins: []string{origin}, PublicURL: origin,
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- a.Run(ctx) }()
	time.Sleep(100 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Run = %v, want nil", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not stop within 5s of cancel")
	}
}

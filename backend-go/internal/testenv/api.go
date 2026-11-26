package testenv

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"
	"time"

	"connectrpc.com/connect"

	"monarch/backend/internal/account"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/platform/mail"
	"monarch/backend/internal/server"
	"monarch/backend/internal/validation"
)

// BrowserOrigin is the Origin that browser-like test clients send; it is the
// only origin the test API allows.
const BrowserOrigin = "http://test.local"

// API is a running test server wired like production.
type API struct {
	URL  string
	HTTP *http.Client // has a cookie jar
	Mail *mail.Fake
	Env  *Env
}

type apiConfig struct{ now func() time.Time }

// APIOption customises StartAPI.
type APIOption func(*apiConfig)

// WithClock overrides the service and session clock.
func WithClock(now func() time.Time) APIOption { return func(c *apiConfig) { c.now = now } }

// StartAPI serves the real server.NewHandler (validation, then auth
// interceptors) on an httptest server and stops it when the test ends.
func StartAPI(t *testing.T, env *Env, opts ...APIOption) *API {
	t.Helper()
	cfg := apiConfig{now: func() time.Time { return time.Now().UTC() }}
	for _, o := range opts {
		o(&cfg)
	}
	fake := &mail.Fake{}
	sessions := auth.NewSessions(env.Queries, cfg.now)
	svc := auth.NewService(auth.ServiceDeps{
		Pool: env.Pool, Queries: env.Queries, Sessions: sessions, Mailer: fake,
		PublicURL: BrowserOrigin, CookieSecure: false, Now: cfg.now,
	})
	val, err := validation.NewInterceptor()
	if err != nil {
		t.Fatalf("testenv: validation interceptor: %v", err)
	}
	srv := httptest.NewServer(server.NewHandler(server.Deps{
		Postgres:     server.PingFunc(func(ctxt context.Context) error { return env.Pool.Ping(ctxt) }),
		Redis:        server.PingFunc(func(ctxt context.Context) error { return env.Redis.Ping(ctxt).Err() }),
		Interceptors: []connect.Interceptor{val, auth.NewInterceptor(sessions, auth.PublicProcedures, false)},
		Auth:         svc,
		Account:      account.NewService(env.Queries, nil),
		Origins:      []string{BrowserOrigin},
	}))
	t.Cleanup(srv.Close)
	jar, _ := cookiejar.New(nil)
	return &API{URL: srv.URL, HTTP: &http.Client{Jar: jar}, Mail: fake, Env: env}
}

// NewClient returns an HTTP client with its own cookie jar (a separate browser).
func (a *API) NewClient() *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar}
}

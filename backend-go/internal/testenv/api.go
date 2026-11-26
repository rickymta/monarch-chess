package testenv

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

	"monarch/backend/internal/account"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/platform/mail"
	"monarch/backend/internal/ratelimit"
	"monarch/backend/internal/realtime"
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

type apiConfig struct {
	now          func() time.Time
	rateLimit    bool
	preAuthLimit int // 0 = production default
}

// APIOption customises StartAPI.
type APIOption func(*apiConfig)

// WithClock overrides the service and session clock.
func WithClock(now func() time.Time) APIOption { return func(c *apiConfig) { c.now = now } }

// WithRateLimit enables the rate-limit interceptor (off by default so tests
// that hammer one IP are not throttled).
func WithRateLimit() APIOption { return func(c *apiConfig) { c.rateLimit = true } }

// WithPreAuthLimit overrides the per-minute pre-auth IP limit used when
// WithRateLimit is on.
func WithPreAuthLimit(n int) APIOption { return func(c *apiConfig) { c.preAuthLimit = n } }

// StartAPI serves the real server.NewHandler (validation, then auth
// interceptors) on an httptest server and stops it when the test ends.
func StartAPI(t *testing.T, env *Env, opts ...APIOption) *API {
	t.Helper()
	cfg := apiConfig{now: func() time.Time { return time.Now().UTC() }}
	for _, o := range opts {
		o(&cfg)
	}
	trusted := []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8"), netip.MustParsePrefix("::1/128")}
	fake := &mail.Fake{}
	sessions := auth.NewSessions(env.Queries, cfg.now)
	svc := auth.NewService(auth.ServiceDeps{
		Pool: env.Pool, Queries: env.Queries, Sessions: sessions, Mailer: fake,
		PublicURL: BrowserOrigin, TrustedProxies: trusted, CookieSecure: false, Now: cfg.now,
		Disconnector: realtime.NewBus(env.Redis),
	})
	val, err := validation.NewInterceptor()
	if err != nil {
		t.Fatalf("testenv: validation interceptor: %v", err)
	}
	// Same order as production: validate, pre-auth IP limit, authenticate, rate-limit.
	interceptors := []connect.Interceptor{val}
	var limiter *ratelimit.Limiter
	if cfg.rateLimit {
		limiter = ratelimit.NewLimiter(env.Redis, slog.New(slog.NewTextHandler(io.Discard, nil)))
		if cfg.preAuthLimit > 0 {
			interceptors = append(interceptors, ratelimit.NewPreAuthInterceptorWithRule(limiter, trusted,
				ratelimit.Rule{Name: "preauth", Limit: cfg.preAuthLimit, Window: time.Minute}))
		} else {
			interceptors = append(interceptors, ratelimit.NewPreAuthInterceptor(limiter, trusted))
		}
	}
	interceptors = append(interceptors, auth.NewInterceptor(sessions, auth.PublicProcedures, false))
	if cfg.rateLimit {
		interceptors = append(interceptors, ratelimit.NewInterceptor(limiter, trusted))
	}
	tickets := realtime.NewTickets(env.Redis, 0)
	hub := realtime.NewHub(realtime.HubOptions{
		Redis: env.Redis, Tickets: tickets, AllowedOrigins: []string{BrowserOrigin},
		Users: realtime.StoreUsers{Queries: env.Queries, Now: cfg.now},
		Log:   slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	hubCtx, stopHub := context.WithCancel(context.Background())
	hubDone := make(chan struct{})
	go func() { defer close(hubDone); _ = hub.Run(hubCtx) }()
	srv := httptest.NewServer(server.NewHandler(server.Deps{
		Postgres:     server.PingFunc(func(ctxt context.Context) error { return env.Pool.Ping(ctxt) }),
		Redis:        server.PingFunc(func(ctxt context.Context) error { return env.Redis.Ping(ctxt).Err() }),
		Interceptors: interceptors,
		Auth:         svc,
		Account:      account.NewService(env.Queries, nil),
		Realtime:     realtime.NewService(tickets),
		WS:           hub,
		Origins:      []string{BrowserOrigin},
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { stopHub(); <-hubDone }) // runs before srv.Close
	jar, _ := cookiejar.New(nil)
	return &API{URL: srv.URL, HTTP: &http.Client{Jar: jar}, Mail: fake, Env: env}
}

// NewClient returns an HTTP client with its own cookie jar (a separate browser).
func (a *API) NewClient() *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar}
}

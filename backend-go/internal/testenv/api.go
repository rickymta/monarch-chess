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

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/app"
	"monarch/backend/internal/platform/mail"
	"monarch/backend/internal/ratelimit"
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
	App  *app.App
}

type apiConfig struct {
	now          func() time.Time
	rateLimit    bool
	preAuthLimit int // 0 = production default
	workers      bool
	lbTTL        time.Duration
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

// WithWorkers enables background workers (off by default; tests call a
// worker's Tick directly for deterministic results).
func WithWorkers() APIOption { return func(c *apiConfig) { c.workers = true } }

// WithLeaderboardTTL shortens the leaderboard cache TTL.
func WithLeaderboardTTL(d time.Duration) APIOption { return func(c *apiConfig) { c.lbTTL = d } }

// StartAPI serves the handler built by app.New on an httptest server and
// stops it when the test ends.
func StartAPI(t *testing.T, env *Env, opts ...APIOption) *API {
	t.Helper()
	return StartAPIs(t, env, 1, opts...)[0]
}

// StartAPIs starts n independent instances that share env (one Postgres and
// one Redis), like n replicas of the production binary. Each has its own App,
// workers and leader locks.
func StartAPIs(t *testing.T, env *Env, n int, opts ...APIOption) []*API {
	t.Helper()
	out := make([]*API, n)
	for i := range out {
		out[i] = startOne(t, env, opts)
	}
	return out
}

func startOne(t *testing.T, env *Env, opts []APIOption) *API {
	t.Helper()
	cfg := apiConfig{now: func() time.Time { return time.Now().UTC() }}
	for _, o := range opts {
		o(&cfg)
	}
	fake := &mail.Fake{}
	ao := app.Options{
		Pool: env.Pool, Redis: env.Redis, Mailer: fake,
		PublicOrigins: []string{BrowserOrigin}, PublicURL: BrowserOrigin,
		TrustedProxies: []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8"), netip.MustParsePrefix("::1/128")},
		Now:            cfg.now,
		Log:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		RateLimit:      cfg.rateLimit,
		DisableWorkers: !cfg.workers,
		LeaderboardTTL: cfg.lbTTL,
	}
	if cfg.preAuthLimit > 0 {
		ao.PreAuthRule = &ratelimit.Rule{Name: "preauth", Limit: cfg.preAuthLimit, Window: time.Minute}
	}
	a, err := app.New(ao)
	if err != nil {
		t.Fatalf("testenv: app.New: %v", err)
	}
	runCtx, stop := context.WithCancel(context.Background())
	runDone := make(chan struct{})
	go func() { defer close(runDone); _ = a.Run(runCtx) }()
	srv := httptest.NewServer(a.Handler)
	t.Cleanup(srv.Close)
	t.Cleanup(func() { stop(); <-runDone }) // runs before srv.Close
	jar, _ := cookiejar.New(nil)
	return &API{URL: srv.URL, HTTP: &http.Client{Jar: jar}, Mail: fake, Env: env, App: a}
}

// NewClient returns an HTTP client with its own cookie jar (a separate browser).
func (a *API) NewClient() *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar}
}

// Guest is an anonymous visitor: Connect clients without cookies.
type Guest struct {
	url         string
	HTTP        *http.Client
	Game        monarchv1connect.GameServiceClient
	Chat        monarchv1connect.ChatServiceClient
	Leaderboard monarchv1connect.LeaderboardServiceClient
	Realtime    monarchv1connect.RealtimeServiceClient
	System      monarchv1connect.SystemServiceClient
	// Staff holds the admin console clients (always unauthenticated here).
	Staff StaffClients
}

// Guest returns clients that carry no session cookie. Later tasks add the
// services guests may call.
func (a *API) Guest() *Guest {
	hc := &http.Client{Transport: originRT{}}
	return &Guest{
		url: a.URL, HTTP: hc, Game: monarchv1connect.NewGameServiceClient(hc, a.URL),
		Chat:        monarchv1connect.NewChatServiceClient(hc, a.URL),
		Leaderboard: monarchv1connect.NewLeaderboardServiceClient(hc, a.URL),
		Realtime:    monarchv1connect.NewRealtimeServiceClient(hc, a.URL),
		System:      monarchv1connect.NewSystemServiceClient(hc, a.URL),
		Staff:       newStaffClients(hc, a.URL),
	}
}

// StaffClients are the clients of the admin console services.
type StaffClients struct {
	User        monarchv1connect.AdminUserServiceClient
	Game        monarchv1connect.AdminGameServiceClient
	Report      monarchv1connect.AdminReportServiceClient
	Catalog     monarchv1connect.AdminCatalogServiceClient
	Settings    monarchv1connect.AdminSettingsServiceClient
	Stats       monarchv1connect.AdminStatsServiceClient
	Audit       monarchv1connect.AdminAuditServiceClient
	Progression monarchv1connect.AdminProgressionServiceClient
	Chat        monarchv1connect.AdminChatServiceClient
}

func newStaffClients(hc *http.Client, url string) StaffClients {
	return StaffClients{
		User:        monarchv1connect.NewAdminUserServiceClient(hc, url),
		Game:        monarchv1connect.NewAdminGameServiceClient(hc, url),
		Report:      monarchv1connect.NewAdminReportServiceClient(hc, url),
		Catalog:     monarchv1connect.NewAdminCatalogServiceClient(hc, url),
		Settings:    monarchv1connect.NewAdminSettingsServiceClient(hc, url),
		Stats:       monarchv1connect.NewAdminStatsServiceClient(hc, url),
		Audit:       monarchv1connect.NewAdminAuditServiceClient(hc, url),
		Progression: monarchv1connect.NewAdminProgressionServiceClient(hc, url),
		Chat:        monarchv1connect.NewAdminChatServiceClient(hc, url),
	}
}

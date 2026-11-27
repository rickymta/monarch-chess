// Package app is the single place where services, interceptors and background
// workers are wired together. Both cmd/api and testenv build the server here,
// so production and tests cannot drift apart.
package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"sync"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"monarch/backend/internal/account"
	"monarch/backend/internal/admin"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/chat"
	"monarch/backend/internal/game"
	"monarch/backend/internal/leaderboard"
	"monarch/backend/internal/matchmaking"
	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/platform/mail"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/ratelimit"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/report"
	"monarch/backend/internal/server"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/shop"
	"monarch/backend/internal/store"
	"monarch/backend/internal/system"
	"monarch/backend/internal/validation"
)

// Worker is a long-running background loop. Run blocks until ctx is
// cancelled and returns nil (or ctx.Err()) on a clean stop.
type Worker interface {
	Run(ctx context.Context) error
}

// Options configure New.
type Options struct {
	Pool   *pgxpool.Pool
	Redis  *redis.Client
	Mailer mail.Sender

	PublicOrigins  []string
	PublicURL      string
	CookieSecure   bool
	TrustedProxies []netip.Prefix

	// Now defaults to time.Now().UTC(); Log defaults to slog.Default().
	Now func() time.Time
	Log *slog.Logger

	// RateLimit enables the pre-auth IP limiter and the per-user limiter.
	RateLimit bool
	// PreAuthRule overrides the production pre-auth rule (nil = default).
	PreAuthRule *ratelimit.Rule
	// DisableWorkers makes Run drive only the realtime hub.
	DisableWorkers bool
	// LeaderboardTTL overrides the leaderboard cache TTL (0 = 60 s).
	LeaderboardTTL time.Duration
}

// App is the wired application.
type App struct {
	Handler http.Handler
	Hub     *realtime.Hub
	Bus     *realtime.Bus
	// Settings is the shared runtime settings store.
	Settings *settings.Store
	// System changes maintenance mode and the banner.
	System *system.Controller
	// Queue is the Redis matchmaking queue.
	Queue *matchmaking.Queue
	// Game is the game service; Sweeper ends expired games and is also
	// registered as a worker (tests call Sweeper.Tick directly).
	Game    *game.Service
	Sweeper *game.Sweeper
	// Abandon forfeits games whose player stayed offline too long.
	Abandon *game.AbandonWatcher
	// Matchmaker pairs queued players (leader-only).
	Matchmaker *matchmaking.Worker
	// Progression turns finished games into XP, rank points and rewards.
	Progression *progression.Worker
	// Seasons closes expired seasons and grants season rewards.
	Seasons *progression.RolloverWorker
	// AdminStats publishes live dashboard numbers to the admin topic (leader-only).
	AdminStats *admin.StatsWorker
	// ChatJanitor removes chat messages past their retention (leader-only).
	ChatJanitor *chat.Janitor

	workers        []Worker
	disableWorkers bool
}

// New wires every service. Later phases add services and workers here only.
func New(o Options) (*App, error) {
	if o.Now == nil {
		o.Now = func() time.Time { return time.Now().UTC() }
	}
	if o.Log == nil {
		o.Log = slog.Default()
	}
	validator, err := validation.NewInterceptor()
	if err != nil {
		return nil, fmt.Errorf("validator: %w", err)
	}
	queries := store.New(o.Pool)
	sessions := auth.NewSessions(queries, o.Now)
	settingsStore := settings.NewStore(queries, 0, o.Log).WithClock(o.Now)
	bus := realtime.NewBus(o.Redis)
	tickets := realtime.NewTickets(o.Redis, 0)
	hub := realtime.NewHub(realtime.HubOptions{
		Redis:          o.Redis,
		Tickets:        tickets,
		Users:          realtime.StoreUsers{Queries: queries, Now: o.Now},
		Topics:         admin.StaffTopics{Inner: game.TopicLookup{Queries: queries}, Queries: queries},
		AllowedOrigins: o.PublicOrigins,
		Log:            o.Log,
	})
	authSvc := auth.NewService(auth.ServiceDeps{
		Pool: o.Pool, Queries: queries, Sessions: sessions, Mailer: o.Mailer,
		PublicURL: o.PublicURL, CookieSecure: o.CookieSecure, TrustedProxies: o.TrustedProxies,
		Now: o.Now, Disconnector: bus, Log: o.Log,
	})

	// Order matters: validate, coarse pre-auth IP limit, authenticate, rate-limit.
	interceptors := []connect.Interceptor{validator}
	var limiter *ratelimit.Limiter
	if o.RateLimit {
		limiter = ratelimit.NewLimiter(o.Redis, o.Log)
		if o.PreAuthRule != nil {
			interceptors = append(interceptors, ratelimit.NewPreAuthInterceptorWithRule(limiter, o.TrustedProxies, *o.PreAuthRule))
		} else {
			interceptors = append(interceptors, ratelimit.NewPreAuthInterceptor(limiter, o.TrustedProxies))
		}
	}
	interceptors = append(interceptors, auth.NewInterceptor(sessions, auth.PublicProcedures, o.CookieSecure))
	interceptors = append(interceptors, admin.NewInterceptor(o.TrustedProxies))
	if o.RateLimit {
		interceptors = append(interceptors, ratelimit.NewInterceptor(limiter, o.TrustedProxies))
	}

	queue := matchmaking.NewQueue(o.Redis)
	gameSvc := game.NewService(game.Deps{
		Pool: o.Pool, Queries: queries, Bus: bus, Redis: o.Redis, Settings: settingsStore, Queue: queue, Now: o.Now, Log: o.Log,
	})
	sweeper := game.NewSweeper(gameSvc, 0)
	abandon := game.NewAbandonWatcher(gameSvc, o.Redis, leader.New(o.Redis, "leader:abandon", 3*time.Second), 0)

	// Interval 500 ms gives a leader TTL of max(2s, 3*500ms) = 2s.
	matcher := matchmaking.NewWorker(matchmaking.WorkerDeps{
		Queue: queue, Game: gameSvc, Bus: bus, Settings: settingsStore, Redis: o.Redis,
		Lock: leader.New(o.Redis, "leader:matchmaking", 2*time.Second), Now: o.Now, Log: o.Log,
	}, 500*time.Millisecond)

	progDeps := progression.Deps{Pool: o.Pool, Queries: queries, Bus: bus, Settings: settingsStore, Now: o.Now, Log: o.Log}
	prog := progression.NewWorker(progDeps, 0)
	seasons := progression.NewRolloverWorker(progDeps, 0)

	statsDeps := admin.StatsDeps{Queries: queries, Redis: o.Redis, Queue: queue, Now: o.Now, Log: o.Log}
	adminStats := admin.NewStatsWorker(statsDeps, leader.New(o.Redis, "leader:adminstats", 15*time.Second), 0)

	chatJanitor := chat.NewJanitor(chat.JanitorDeps{
		Queries: queries, Settings: settingsStore, Lock: leader.New(o.Redis, "leader:chat-janitor", 90*time.Minute), Now: o.Now, Log: o.Log,
	}, 0)

	ctl := system.NewController(settingsStore, bus, o.Now, o.Log)
	handler := server.NewHandler(server.Deps{
		Postgres:         server.PingFunc(o.Pool.Ping),
		Redis:            server.PingFunc(func(ctx context.Context) error { return o.Redis.Ping(ctx).Err() }),
		Interceptors:     interceptors,
		Auth:             authSvc,
		Account:          account.NewService(o.Pool, queries, o.Log).WithClock(o.Now).WithQueue(queue),
		Matchmaking:      matchmaking.NewService(matchmaking.Deps{Pool: o.Pool, Queries: queries, Queue: queue, Bus: bus, Settings: settingsStore, Now: o.Now, Log: o.Log}),
		Report:           report.NewService(report.Deps{Queries: queries, Now: o.Now, Log: o.Log}),
		Leaderboard:      leaderboard.NewService(leaderboard.Deps{Queries: queries, Redis: o.Redis, Now: o.Now, Log: o.Log, TTL: o.LeaderboardTTL}),
		Season:           progression.NewSeasonService(progDeps),
		System:           system.NewService(settingsStore, o.Log),
		Game:             gameSvc,
		Chat:             chat.NewService(chat.Deps{Pool: o.Pool, Queries: queries, Bus: bus, Settings: settingsStore, Now: o.Now, Log: o.Log}),
		AdminChat:        chat.NewAdminService(chat.AdminDeps{Pool: o.Pool, Queries: queries, Bus: bus, Now: o.Now, Log: o.Log}),
		Shop:             shop.NewService(shop.Deps{Pool: o.Pool, Queries: queries, Bus: bus, Now: o.Now, Log: o.Log}),
		AdminGame:        game.NewAdminService(gameSvc),
		AdminCatalog:     shop.NewAdminCatalogService(shop.Deps{Pool: o.Pool, Queries: queries, Bus: bus, Now: o.Now, Log: o.Log}),
		AdminReport:      report.NewAdminService(report.AdminDeps{Pool: o.Pool, Queries: queries, Now: o.Now, Log: o.Log}),
		AdminSettings:    system.NewAdminSettingsService(system.AdminDeps{Pool: o.Pool, Queries: queries, Store: settingsStore, Controller: ctl, Now: o.Now, Log: o.Log}),
		AdminProgression: progression.NewAdminService(progDeps),
		AdminStats:       admin.NewStatsService(statsDeps),
		AdminAudit:       audit.NewService(queries, o.Log),
		AdminUser:        admin.NewUserService(admin.UserDeps{Pool: o.Pool, Queries: queries, Bus: bus, Redis: o.Redis, Queue: queue, Sessions: sessions, Now: o.Now, Log: o.Log}),
		Realtime:         realtime.NewService(tickets),
		WS:               hub,
		Origins:          o.PublicOrigins,
	})
	return &App{
		Handler: handler, Queue: queue, Hub: hub, Bus: bus, Settings: settingsStore, System: ctl, Game: gameSvc, Sweeper: sweeper, Abandon: abandon, Matchmaker: matcher, Progression: prog, Seasons: seasons, AdminStats: adminStats, ChatJanitor: chatJanitor,
		workers: []Worker{sweeper, abandon, matcher, prog, seasons, adminStats, chatJanitor}, disableWorkers: o.DisableWorkers,
	}, nil
}

// Run drives the realtime hub and every registered worker (unless workers are
// disabled). It returns only after all of them have stopped. A failing runner
// cancels the others; context cancellation is not an error.
func (a *App) Run(ctx context.Context) error {
	runners := []namedWorker{{"realtime hub", a.Hub}}
	if !a.disableWorkers {
		for i, w := range a.workers {
			runners = append(runners, namedWorker{workerName(w, i), w})
		}
	}
	return runAll(ctx, runners)
}

// workerName uses the worker's own Name when it has one.
func workerName(w Worker, i int) string {
	if n, ok := w.(interface{ Name() string }); ok {
		return n.Name()
	}
	return fmt.Sprintf("worker %d", i)
}

// runAll runs every runner until all stop; a failing runner cancels the rest.
func runAll(ctx context.Context, runners []namedWorker) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		wg   sync.WaitGroup
		mu   sync.Mutex
		errs []error
	)
	for _, r := range runners {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := r.w.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
				mu.Lock()
				errs = append(errs, fmt.Errorf("%s: %w", r.name, err))
				mu.Unlock()
				cancel()
			}
		}()
	}
	wg.Wait()
	return errors.Join(errs...)
}

type namedWorker struct {
	name string
	w    Worker
}

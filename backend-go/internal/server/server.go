// Package server assembles the HTTP handler: Connect services, health checks
// and the WebSocket endpoint.
package server

import (
	"context"
	"net/http"
	"time"

	"connectrpc.com/connect"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/auth"
)

const (
	maxRPCBody  = 64 << 10 // per-message limit for Connect handlers
	maxHTTPBody = 1 << 20  // outer bound for any request body
)

// Pinger reports whether a dependency is reachable.
type Pinger interface {
	Ping(ctx context.Context) error
}

// PingFunc adapts a function to Pinger.
type PingFunc func(ctx context.Context) error

// Ping implements Pinger.
func (f PingFunc) Ping(ctx context.Context) error { return f(ctx) }

// Deps are the dependencies checked by /readyz.
type Deps struct {
	Postgres Pinger
	Redis    Pinger
	// Interceptors wrap every mounted Connect handler (e.g. request validation).
	Interceptors []connect.Interceptor
	// Auth serves AuthService; nil mounts the Unimplemented handler.
	Auth monarchv1connect.AuthServiceHandler
	// Account serves AccountService; nil mounts the Unimplemented handler.
	Account monarchv1connect.AccountServiceHandler
	// Realtime serves RealtimeService; nil mounts the Unimplemented handler.
	Realtime monarchv1connect.RealtimeServiceHandler
	// Shop serves ShopService; nil mounts the Unimplemented handler.
	Shop monarchv1connect.ShopServiceHandler
	// Game serves GameService; nil mounts the Unimplemented handler.
	Game monarchv1connect.GameServiceHandler
	// Matchmaking serves MatchmakingService; nil mounts the Unimplemented handler.
	Matchmaking monarchv1connect.MatchmakingServiceHandler
	// Leaderboard serves LeaderboardService; nil mounts the Unimplemented handler.
	Leaderboard monarchv1connect.LeaderboardServiceHandler
	// Season serves SeasonService; nil mounts the Unimplemented handler.
	Season monarchv1connect.SeasonServiceHandler
	// System serves SystemService; nil mounts the Unimplemented handler.
	System monarchv1connect.SystemServiceHandler
	// Chat serves ChatService; nil mounts the Unimplemented handler.
	Chat monarchv1connect.ChatServiceHandler
	// AdminChat serves AdminChatService; nil mounts the Unimplemented handler.
	AdminChat monarchv1connect.AdminChatServiceHandler
	// Report serves ReportService; nil mounts the Unimplemented handler.
	Report monarchv1connect.ReportServiceHandler
	// AdminUser serves AdminUserService; nil mounts the Unimplemented handler.
	AdminUser monarchv1connect.AdminUserServiceHandler
	// AdminGame serves AdminGameService; nil mounts the Unimplemented handler.
	AdminGame monarchv1connect.AdminGameServiceHandler
	// AdminReport serves AdminReportService; nil mounts the Unimplemented handler.
	AdminReport monarchv1connect.AdminReportServiceHandler
	// AdminCatalog serves AdminCatalogService; nil mounts the Unimplemented handler.
	AdminCatalog monarchv1connect.AdminCatalogServiceHandler
	// AdminSettings serves AdminSettingsService; nil mounts the Unimplemented handler.
	AdminSettings monarchv1connect.AdminSettingsServiceHandler
	// AdminStats serves AdminStatsService; nil mounts the Unimplemented handler.
	AdminStats monarchv1connect.AdminStatsServiceHandler
	// AdminAudit serves AdminAuditService; nil mounts the Unimplemented handler.
	AdminAudit monarchv1connect.AdminAuditServiceHandler
	// AdminProgression serves AdminProgressionService; nil mounts the Unimplemented handler.
	AdminProgression monarchv1connect.AdminProgressionServiceHandler
	// WS serves GET /ws; nil answers 501.
	WS http.Handler
	// Origins are the browser origins allowed to send the session cookie.
	Origins []string
}

// NewHandler builds the root handler. Every Connect service is mounted with
// its Unimplemented handler until real implementations exist.
func NewHandler(d Deps) http.Handler {
	mux := http.NewServeMux()
	mount := func(path string, h http.Handler) { mux.Handle(path, h) }
	// connect-go reads request bodies without a limit by default, and the
	// limit applies before any interceptor runs, so cap it for every handler.
	opts := connect.WithHandlerOptions(
		connect.WithInterceptors(d.Interceptors...),
		connect.WithReadMaxBytes(maxRPCBody),
	)

	var authH monarchv1connect.AuthServiceHandler = monarchv1connect.UnimplementedAuthServiceHandler{}
	if d.Auth != nil {
		authH = d.Auth
	}
	mount(monarchv1connect.NewAuthServiceHandler(authH, opts))
	var accountH monarchv1connect.AccountServiceHandler = monarchv1connect.UnimplementedAccountServiceHandler{}
	if d.Account != nil {
		accountH = d.Account
	}
	mount(monarchv1connect.NewAccountServiceHandler(accountH, opts))
	var gameH monarchv1connect.GameServiceHandler = monarchv1connect.UnimplementedGameServiceHandler{}
	if d.Game != nil {
		gameH = d.Game
	}
	mount(monarchv1connect.NewGameServiceHandler(gameH, opts))
	var chatH monarchv1connect.ChatServiceHandler = monarchv1connect.UnimplementedChatServiceHandler{}
	if d.Chat != nil {
		chatH = d.Chat
	}
	mount(monarchv1connect.NewChatServiceHandler(chatH, opts))
	var adminChatH monarchv1connect.AdminChatServiceHandler = monarchv1connect.UnimplementedAdminChatServiceHandler{}
	if d.AdminChat != nil {
		adminChatH = d.AdminChat
	}
	mount(monarchv1connect.NewAdminChatServiceHandler(adminChatH, opts))
	var mmH monarchv1connect.MatchmakingServiceHandler = monarchv1connect.UnimplementedMatchmakingServiceHandler{}
	if d.Matchmaking != nil {
		mmH = d.Matchmaking
	}
	mount(monarchv1connect.NewMatchmakingServiceHandler(mmH, opts))
	var reportH monarchv1connect.ReportServiceHandler = monarchv1connect.UnimplementedReportServiceHandler{}
	if d.Report != nil {
		reportH = d.Report
	}
	mount(monarchv1connect.NewReportServiceHandler(reportH, opts))
	var lbH monarchv1connect.LeaderboardServiceHandler = monarchv1connect.UnimplementedLeaderboardServiceHandler{}
	if d.Leaderboard != nil {
		lbH = d.Leaderboard
	}
	mount(monarchv1connect.NewLeaderboardServiceHandler(lbH, opts))
	var shopH monarchv1connect.ShopServiceHandler = monarchv1connect.UnimplementedShopServiceHandler{}
	if d.Shop != nil {
		shopH = d.Shop
	}
	mount(monarchv1connect.NewShopServiceHandler(shopH, opts))
	var realtimeH monarchv1connect.RealtimeServiceHandler = monarchv1connect.UnimplementedRealtimeServiceHandler{}
	if d.Realtime != nil {
		realtimeH = d.Realtime
	}
	mount(monarchv1connect.NewRealtimeServiceHandler(realtimeH, opts))
	var seasonH monarchv1connect.SeasonServiceHandler = monarchv1connect.UnimplementedSeasonServiceHandler{}
	if d.Season != nil {
		seasonH = d.Season
	}
	mount(monarchv1connect.NewSeasonServiceHandler(seasonH, opts))
	var systemH monarchv1connect.SystemServiceHandler = monarchv1connect.UnimplementedSystemServiceHandler{}
	if d.System != nil {
		systemH = d.System
	}
	mount(monarchv1connect.NewSystemServiceHandler(systemH, opts))
	var adminUserH monarchv1connect.AdminUserServiceHandler = monarchv1connect.UnimplementedAdminUserServiceHandler{}
	if d.AdminUser != nil {
		adminUserH = d.AdminUser
	}
	mount(monarchv1connect.NewAdminUserServiceHandler(adminUserH, opts))
	var adminGameH monarchv1connect.AdminGameServiceHandler = monarchv1connect.UnimplementedAdminGameServiceHandler{}
	if d.AdminGame != nil {
		adminGameH = d.AdminGame
	}
	mount(monarchv1connect.NewAdminGameServiceHandler(adminGameH, opts))
	var adminReportH monarchv1connect.AdminReportServiceHandler = monarchv1connect.UnimplementedAdminReportServiceHandler{}
	if d.AdminReport != nil {
		adminReportH = d.AdminReport
	}
	mount(monarchv1connect.NewAdminReportServiceHandler(adminReportH, opts))
	var adminCatalogH monarchv1connect.AdminCatalogServiceHandler = monarchv1connect.UnimplementedAdminCatalogServiceHandler{}
	if d.AdminCatalog != nil {
		adminCatalogH = d.AdminCatalog
	}
	mount(monarchv1connect.NewAdminCatalogServiceHandler(adminCatalogH, opts))
	var adminSettingsH monarchv1connect.AdminSettingsServiceHandler = monarchv1connect.UnimplementedAdminSettingsServiceHandler{}
	if d.AdminSettings != nil {
		adminSettingsH = d.AdminSettings
	}
	mount(monarchv1connect.NewAdminSettingsServiceHandler(adminSettingsH, opts))
	var adminStatsH monarchv1connect.AdminStatsServiceHandler = monarchv1connect.UnimplementedAdminStatsServiceHandler{}
	if d.AdminStats != nil {
		adminStatsH = d.AdminStats
	}
	mount(monarchv1connect.NewAdminStatsServiceHandler(adminStatsH, opts))
	var adminAuditH monarchv1connect.AdminAuditServiceHandler = monarchv1connect.UnimplementedAdminAuditServiceHandler{}
	if d.AdminAudit != nil {
		adminAuditH = d.AdminAudit
	}
	mount(monarchv1connect.NewAdminAuditServiceHandler(adminAuditH, opts))
	var adminProgressionH monarchv1connect.AdminProgressionServiceHandler = monarchv1connect.UnimplementedAdminProgressionServiceHandler{}
	if d.AdminProgression != nil {
		adminProgressionH = d.AdminProgression
	}
	mount(monarchv1connect.NewAdminProgressionServiceHandler(adminProgressionH, opts))

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		for _, p := range []Pinger{d.Postgres, d.Redis} {
			if p == nil || p.Ping(ctx) != nil {
				http.Error(w, "not ready", http.StatusServiceUnavailable)
				return
			}
		}
		_, _ = w.Write([]byte("ready"))
	})
	if d.WS != nil {
		mux.Handle("/ws", d.WS)
	} else {
		mux.HandleFunc("/ws", func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "websocket not implemented", http.StatusNotImplemented)
		})
	}
	return http.MaxBytesHandler(auth.OriginGuard(d.Origins, mux), maxHTTPBody)
}

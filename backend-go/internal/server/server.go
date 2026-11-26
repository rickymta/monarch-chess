// Package server assembles the HTTP handler: Connect services, health checks
// and the WebSocket placeholder.
package server

import (
	"context"
	"net/http"
	"time"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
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
}

// NewHandler builds the root handler. Every Connect service is mounted with
// its Unimplemented handler until real implementations exist.
func NewHandler(d Deps) http.Handler {
	mux := http.NewServeMux()
	mount := func(path string, h http.Handler) { mux.Handle(path, h) }

	mount(monarchv1connect.NewAuthServiceHandler(monarchv1connect.UnimplementedAuthServiceHandler{}))
	mount(monarchv1connect.NewAccountServiceHandler(monarchv1connect.UnimplementedAccountServiceHandler{}))
	mount(monarchv1connect.NewGameServiceHandler(monarchv1connect.UnimplementedGameServiceHandler{}))
	mount(monarchv1connect.NewMatchmakingServiceHandler(monarchv1connect.UnimplementedMatchmakingServiceHandler{}))
	mount(monarchv1connect.NewLeaderboardServiceHandler(monarchv1connect.UnimplementedLeaderboardServiceHandler{}))
	mount(monarchv1connect.NewShopServiceHandler(monarchv1connect.UnimplementedShopServiceHandler{}))
	mount(monarchv1connect.NewReportServiceHandler(monarchv1connect.UnimplementedReportServiceHandler{}))
	mount(monarchv1connect.NewRealtimeServiceHandler(monarchv1connect.UnimplementedRealtimeServiceHandler{}))
	mount(monarchv1connect.NewAdminUserServiceHandler(monarchv1connect.UnimplementedAdminUserServiceHandler{}))
	mount(monarchv1connect.NewAdminGameServiceHandler(monarchv1connect.UnimplementedAdminGameServiceHandler{}))
	mount(monarchv1connect.NewAdminReportServiceHandler(monarchv1connect.UnimplementedAdminReportServiceHandler{}))
	mount(monarchv1connect.NewAdminCatalogServiceHandler(monarchv1connect.UnimplementedAdminCatalogServiceHandler{}))
	mount(monarchv1connect.NewAdminSettingsServiceHandler(monarchv1connect.UnimplementedAdminSettingsServiceHandler{}))
	mount(monarchv1connect.NewAdminStatsServiceHandler(monarchv1connect.UnimplementedAdminStatsServiceHandler{}))
	mount(monarchv1connect.NewAdminAuditServiceHandler(monarchv1connect.UnimplementedAdminAuditServiceHandler{}))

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
	mux.HandleFunc("/ws", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "websocket not implemented", http.StatusNotImplemented)
	})
	return mux
}

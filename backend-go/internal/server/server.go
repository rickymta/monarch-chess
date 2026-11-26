// Package server assembles the HTTP handler: Connect services, health checks
// and the WebSocket placeholder.
package server

import (
	"context"
	"net/http"
	"time"

	"connectrpc.com/connect"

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
	// Interceptors wrap every mounted Connect handler (e.g. request validation).
	Interceptors []connect.Interceptor
}

// NewHandler builds the root handler. Every Connect service is mounted with
// its Unimplemented handler until real implementations exist.
func NewHandler(d Deps) http.Handler {
	mux := http.NewServeMux()
	mount := func(path string, h http.Handler) { mux.Handle(path, h) }
	opts := connect.WithInterceptors(d.Interceptors...)

	mount(monarchv1connect.NewAuthServiceHandler(monarchv1connect.UnimplementedAuthServiceHandler{}, opts))
	mount(monarchv1connect.NewAccountServiceHandler(monarchv1connect.UnimplementedAccountServiceHandler{}, opts))
	mount(monarchv1connect.NewGameServiceHandler(monarchv1connect.UnimplementedGameServiceHandler{}, opts))
	mount(monarchv1connect.NewMatchmakingServiceHandler(monarchv1connect.UnimplementedMatchmakingServiceHandler{}, opts))
	mount(monarchv1connect.NewLeaderboardServiceHandler(monarchv1connect.UnimplementedLeaderboardServiceHandler{}, opts))
	mount(monarchv1connect.NewShopServiceHandler(monarchv1connect.UnimplementedShopServiceHandler{}, opts))
	mount(monarchv1connect.NewReportServiceHandler(monarchv1connect.UnimplementedReportServiceHandler{}, opts))
	mount(monarchv1connect.NewRealtimeServiceHandler(monarchv1connect.UnimplementedRealtimeServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminUserServiceHandler(monarchv1connect.UnimplementedAdminUserServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminGameServiceHandler(monarchv1connect.UnimplementedAdminGameServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminReportServiceHandler(monarchv1connect.UnimplementedAdminReportServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminCatalogServiceHandler(monarchv1connect.UnimplementedAdminCatalogServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminSettingsServiceHandler(monarchv1connect.UnimplementedAdminSettingsServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminStatsServiceHandler(monarchv1connect.UnimplementedAdminStatsServiceHandler{}, opts))
	mount(monarchv1connect.NewAdminAuditServiceHandler(monarchv1connect.UnimplementedAdminAuditServiceHandler{}, opts))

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

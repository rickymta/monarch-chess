// Command api runs the Monarch Connect/gRPC server.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"connectrpc.com/connect"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"golang.org/x/net/http2"
	"golang.org/x/net/http2/h2c"

	"monarch/backend/internal/admin"
	"monarch/backend/internal/config"
	"monarch/backend/internal/platform/db"
	mlog "monarch/backend/internal/platform/log"
	mredis "monarch/backend/internal/platform/redis"
	"monarch/backend/internal/server"
	"monarch/backend/internal/store"
	"monarch/backend/internal/validation"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "fatal:", err)
		os.Exit(1)
	}
}

func run() error {
	args := os.Args[1:]
	if len(args) == 0 || args[0] == "serve" {
		return serve()
	}
	if args[0] == "admin" {
		return adminCmd(args[1:], os.Stdin, os.Stdout)
	}
	return fmt.Errorf("unknown command %q (use: serve | admin create | admin promote)", args[0])
}

func serve() error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	logger := mlog.New(os.Stdout, cfg.LogLevel)
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Pools connect lazily, so boot succeeds even when dependencies are down.
	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	if cfg.BootstrapAdminEmail != "" {
		if err := admin.BootstrapFromEnv(ctx, store.New(pool), cfg.BootstrapAdminEmail, logger); err != nil {
			return fmt.Errorf("bootstrap admin: %w", err)
		}
	}
	rdb, err := mredis.New(cfg.RedisURL)
	if err != nil {
		return fmt.Errorf("redis: %w", err)
	}
	defer rdb.Close()

	validator, err := validation.NewInterceptor()
	if err != nil {
		return fmt.Errorf("validator: %w", err)
	}
	redisPing := func(ctx context.Context) error { return rdb.Ping(ctx).Err() }
	handler := server.NewHandler(server.Deps{
		Postgres:     server.PingFunc(pool.Ping),
		Redis:        server.PingFunc(redisPing),
		Interceptors: []connect.Interceptor{validator},
	})

	apiSrv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           h2c.NewHandler(handler, &http2.Server{}),
		ReadHeaderTimeout: 10 * time.Second,
	}
	mux := http.NewServeMux()
	mux.Handle("/metrics", promhttp.Handler())
	metricsSrv := &http.Server{Addr: cfg.MetricsAddr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}

	errc := make(chan error, 2)
	for name, s := range map[string]*http.Server{"api": apiSrv, "metrics": metricsSrv} {
		go func() {
			logger.Info("listening", "server", name, "addr", s.Addr)
			if err := s.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				errc <- fmt.Errorf("%s server: %w", name, err)
			}
		}()
	}

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
		logger.Info("shutting down")
	}
	shutCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	var errs []error
	errs = append(errs, apiSrv.Shutdown(shutCtx), metricsSrv.Shutdown(shutCtx))
	return errors.Join(errs...)
}

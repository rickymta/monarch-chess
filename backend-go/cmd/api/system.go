package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"time"

	"github.com/google/uuid"

	"monarch/backend/internal/config"
	"monarch/backend/internal/platform/db"
	mlog "monarch/backend/internal/platform/log"
	mredis "monarch/backend/internal/platform/redis"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
	"monarch/backend/internal/system"
)

const systemUsage = `usage: api system maintenance on --message "…" | api system maintenance off | api system banner --message "…"`

// systemAction is a parsed `api system` command.
type systemAction struct {
	kind    string // "maintenance" or "banner"
	enabled bool   // maintenance only
	message string
}

// parseSystemArgs parses the arguments after "system" without touching any
// dependency.
func parseSystemArgs(args []string) (systemAction, error) {
	if len(args) == 0 {
		return systemAction{}, errors.New(systemUsage)
	}
	var a systemAction
	var rest []string
	switch args[0] {
	case "maintenance":
		if len(args) < 2 || (args[1] != "on" && args[1] != "off") {
			return a, errors.New(systemUsage)
		}
		a = systemAction{kind: "maintenance", enabled: args[1] == "on"}
		rest = args[2:]
	case "banner":
		a = systemAction{kind: "banner"}
		rest = args[1:]
	default:
		return a, fmt.Errorf("unknown system command %q\n%s", args[0], systemUsage)
	}
	fs := flag.NewFlagSet("system "+args[0], flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	msg := fs.String("message", "", "message text")
	if err := fs.Parse(rest); err != nil {
		return a, fmt.Errorf("%w\n%s", err, systemUsage)
	}
	if fs.NArg() > 0 {
		return a, fmt.Errorf("unexpected argument %q\n%s", fs.Arg(0), systemUsage)
	}
	a.message = *msg
	return a, nil
}

// systemCmd runs the offline system subcommands. They need the database and
// Redis (the change is announced to connected clients).
func systemCmd(args []string, stdout io.Writer) error {
	act, err := parseSystemArgs(args)
	if err != nil {
		return err
	}
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	ctx := context.Background()
	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	rdb, err := mredis.New(cfg.RedisURL)
	if err != nil {
		return fmt.Errorf("redis: %w", err)
	}
	defer rdb.Close()

	logger := mlog.New(os.Stderr, cfg.LogLevel)
	slog.SetDefault(logger)
	now := func() time.Time { return time.Now().UTC() }
	st := settings.NewStore(store.New(pool), 0, logger).WithClock(now)
	ctl := system.NewController(st, realtime.NewBus(rdb), now, logger)

	switch act.kind {
	case "maintenance":
		err = ctl.SetMaintenance(ctx, act.enabled, act.message, uuid.Nil)
	default:
		err = ctl.SetBanner(ctx, act.message, uuid.Nil)
	}
	if err != nil {
		return err
	}
	snap, err := ctl.Status(ctx)
	if err != nil {
		return err
	}
	state := "tắt"
	if snap.Maintenance {
		state = "bật"
	}
	fmt.Fprintf(stdout, "Bảo trì: %s (%q)\nBanner: %q\n", state, snap.MaintenanceMessage, snap.Banner)
	return nil
}

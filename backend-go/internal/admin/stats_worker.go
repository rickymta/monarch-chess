package admin

import (
	"context"
	"log/slog"
	"time"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/realtime"
)

const defaultStatsInterval = 5 * time.Second

// StatsWorker publishes AdminStats on the admin topic. Only the leader does.
type StatsWorker struct {
	d        StatsDeps
	bus      *realtime.Bus
	lock     *leader.Lock
	interval time.Duration
	log      *slog.Logger
}

// NewStatsWorker returns a StatsWorker; interval <= 0 means 5 seconds.
func NewStatsWorker(d StatsDeps, lock *leader.Lock, interval time.Duration) *StatsWorker {
	if interval <= 0 {
		interval = defaultStatsInterval
	}
	log := d.Log
	if log == nil {
		log = slog.Default()
	}
	return &StatsWorker{d: d, bus: realtime.NewBus(d.Redis), lock: lock, interval: interval, log: log}
}

// Name identifies the worker in logs and errors.
func (w *StatsWorker) Name() string { return "admin stats" }

// Run ticks until ctx is cancelled. Tick errors are logged, never fatal.
func (w *StatsWorker) Run(ctx context.Context) error {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			rel, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			defer cancel()
			if err := w.lock.Release(rel); err != nil {
				w.log.Error("admin stats release leader", "err", err)
			}
			return nil
		case <-t.C:
			if err := w.Tick(ctx); err != nil && ctx.Err() == nil {
				w.log.Error("admin stats tick", "err", err)
			}
		}
	}
}

// Tick publishes one AdminStats event if this worker holds the leader lock.
func (w *StatsWorker) Tick(ctx context.Context) error {
	if ok, err := w.lock.Acquire(ctx); err != nil || !ok {
		return err
	}
	st, err := Live(ctx, w.d)
	if err != nil {
		return err
	}
	if err := w.bus.Publish(ctx, realtime.AdminTopic, &monarchv1.ServerEvent{
		Payload: &monarchv1.ServerEvent_AdminStats{AdminStats: st},
	}); err != nil {
		w.log.Error("admin stats publish", "err", err)
	}
	return nil
}

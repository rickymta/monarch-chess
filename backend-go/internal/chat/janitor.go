package chat

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

const (
	janitorInterval = time.Hour
	janitorBatch    = 1000
)

// JanitorDeps are the Janitor dependencies.
type JanitorDeps struct {
	Queries  *store.Queries
	Settings *settings.Store
	Lock     *leader.Lock
	Now      func() time.Time
	Log      *slog.Logger
}

// Janitor removes chat messages past their retention. Only the leader runs.
type Janitor struct {
	d        JanitorDeps
	interval time.Duration
}

// NewJanitor returns a Janitor; interval <= 0 means one hour.
func NewJanitor(d JanitorDeps, interval time.Duration) *Janitor {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if interval <= 0 {
		interval = janitorInterval
	}
	return &Janitor{d: d, interval: interval}
}

// Name identifies the worker in logs and errors.
func (j *Janitor) Name() string { return "chat janitor" }

// Run ticks (once at start, then every interval) until ctx is cancelled.
// Tick errors are logged, never fatal.
func (j *Janitor) Run(ctx context.Context) error {
	t := time.NewTicker(j.interval)
	defer t.Stop()
	for {
		if err := j.Tick(ctx); err != nil && ctx.Err() == nil {
			j.d.Log.Error("chat janitor tick", "err", err)
		}
		select {
		case <-ctx.Done():
			if j.d.Lock != nil {
				rel, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
				defer cancel()
				if err := j.d.Lock.Release(rel); err != nil {
					j.d.Log.Error("chat janitor release leader", "err", err)
				}
			}
			return nil
		case <-t.C:
		}
	}
}

// clampDays keeps a retention inside the settings bounds, so a bad value can
// never push the cutoff out of range and delete everything.
func clampDays(d int) int { return min(max(d, 1), settings.MaxChatRetentionDays) }

// Tick deletes global messages older than chat_global_retention_days and game
// messages older than chat_game_retention_days, in batches. A janitor that
// does not hold the leader lock returns nil at once.
func (j *Janitor) Tick(ctx context.Context) error {
	if j.d.Lock != nil {
		if ok, err := j.d.Lock.Acquire(ctx); err != nil || !ok {
			return err
		}
	}
	snap, err := j.d.Settings.Get(ctx)
	if err != nil {
		return fmt.Errorf("settings: %w", err)
	}
	now := j.d.Now().UTC()
	for _, c := range []struct {
		days   int
		delete func(context.Context, store.DeleteOldGlobalChatMessagesParams) (int64, error)
	}{
		{snap.ChatGlobalRetentionDays, j.d.Queries.DeleteOldGlobalChatMessages},
		{snap.ChatGameRetentionDays, func(ctx context.Context, a store.DeleteOldGlobalChatMessagesParams) (int64, error) {
			return j.d.Queries.DeleteOldGameChatMessages(ctx, store.DeleteOldGameChatMessagesParams(a))
		}},
	} {
		cutoff := now.AddDate(0, 0, -clampDays(c.days))
		for {
			n, err := c.delete(ctx, store.DeleteOldGlobalChatMessagesParams{Before: pgTime(cutoff), BatchSize: janitorBatch})
			if err != nil {
				return fmt.Errorf("delete old chat messages: %w", err)
			}
			if n < janitorBatch {
				break
			}
		}
	}
	return nil
}

package progression

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/store"
)

const (
	defaultInterval = time.Second
	MaxAttempts     = 10 // outbox rows with attempts >= MaxAttempts are "failed"
	maxBackoff      = 5 * time.Minute

	kindFinish = "finish"
	kindAnnul  = "annul"
)

// Worker turns finished games into XP, rank points and level rewards.
type Worker struct {
	d        Deps
	interval time.Duration
}

// NewWorker returns a Worker; interval <= 0 means 1 second.
func NewWorker(d Deps, interval time.Duration) *Worker {
	if interval <= 0 {
		interval = defaultInterval
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Worker{d: d, interval: interval}
}

// Name identifies the worker in logs and errors.
func (w *Worker) Name() string { return "progression" }

// Run ticks until ctx is cancelled. Tick errors are logged, never fatal.
func (w *Worker) Run(ctx context.Context) error {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
			if _, err := w.Tick(ctx); err != nil && ctx.Err() == nil {
				w.d.Log.Error("progression tick", "err", err)
			}
		}
	}
}

// backoff is the retry delay after the given number of earlier failed attempts.
func backoff(attempts int) time.Duration {
	if attempts < 0 {
		attempts = 0
	}
	if attempts >= 9 { // 2^9 s = 512 s > cap
		return maxBackoff
	}
	return min(time.Duration(1<<attempts)*time.Second, maxBackoff)
}

// Tick processes up to 50 due outbox rows ('finish' and 'annul') and returns
// how many it processed.
func (w *Worker) Tick(ctx context.Context) (int, error) {
	now := w.d.Now()
	due, err := w.d.Queries.ListDueProgressionOutbox(ctx, store.ListDueProgressionOutboxParams{Now: ts(now), MaxAttempts: MaxAttempts})
	if err != nil {
		return 0, fmt.Errorf("list outbox: %w", err)
	}
	if len(due) == 0 {
		return 0, nil
	}
	snap, err := w.d.Settings.Get(ctx) // before any transaction
	if err != nil {
		return 0, fmt.Errorf("settings: %w", err)
	}
	var n int
	var errs []error
	for _, row := range due {
		if ctx.Err() != nil {
			break
		}
		var ok bool
		var err error
		if row.Kind == kindAnnul {
			ok, err = w.processAnnul(ctx, row.GameID, snap, now)
		} else {
			ok, err = w.processOne(ctx, row.GameID, snap, now)
		}
		if err != nil {
			if ctx.Err() != nil { // shutting down: the failure is the cancellation, not the row
				break
			}
			errs = append(errs, fmt.Errorf("progression %s game %x: %w", row.Kind, row.GameID.Bytes, err))
			w.recordFailure(ctx, row.GameID, row.Kind, int(row.Attempts), err, now)
			continue
		}
		if ok {
			n++
		}
	}
	return n, errors.Join(errs...)
}

// recordFailure bumps attempts in its own transaction after the row's rolled back.
func (w *Worker) recordFailure(ctx context.Context, id pgtype.UUID, kind string, attempts int, cause error, now time.Time) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	tx, err := w.d.Pool.Begin(ctx)
	if err != nil {
		w.d.Log.Error("progression record failure", "err", err)
		return
	}
	defer func() { _ = tx.Rollback(ctx) }()
	got, err := store.New(tx).FailProgressionOutbox(ctx, store.FailProgressionOutboxParams{
		GameID: id, Kind: kind, LastError: pgtype.Text{String: cause.Error(), Valid: true},
		NextAttemptAt: ts(now.Add(backoff(attempts))),
	})
	if err == nil {
		err = tx.Commit(ctx)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return
	}
	if err != nil {
		w.d.Log.Error("progression record failure", "err", err)
		return
	}
	if got >= MaxAttempts {
		w.d.Log.Error("progression outbox giving up", "game", fmt.Sprintf("%x", id.Bytes), "attempts", got, "err", cause)
	}
}

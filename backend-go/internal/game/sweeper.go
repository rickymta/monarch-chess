package game

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

const (
	defaultSweepInterval = 250 * time.Millisecond
	sweepBatch           = 50
	maxSweepBackoff      = 60 * time.Second
	forgetBackoffAfter   = 10 * time.Minute
)

// backoff delays the next attempt on a game whose sweep keeps failing, so a
// poisoned game cannot occupy the batch every tick.
type backoff struct {
	next time.Time
	n    int
}

// Sweeper ends games whose deadline_at has passed: flagged clocks, first
// moves never played and waiting rooms nobody joined.
type Sweeper struct {
	s        *Service
	interval time.Duration

	mu      sync.Mutex
	backoff map[uuid.UUID]backoff
}

// NewSweeper returns a Sweeper; interval <= 0 means 250 ms.
func NewSweeper(s *Service, interval time.Duration) *Sweeper {
	if interval <= 0 {
		interval = defaultSweepInterval
	}
	return &Sweeper{s: s, interval: interval, backoff: map[uuid.UUID]backoff{}}
}

// Name identifies the worker in logs and errors.
func (w *Sweeper) Name() string { return "game sweeper" }

// Run ticks until ctx is cancelled. Tick errors are logged, never fatal.
func (w *Sweeper) Run(ctx context.Context) error {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
			if _, err := w.Tick(ctx); err != nil && ctx.Err() == nil {
				w.s.d.Log.Error("game sweeper tick", "err", err)
			}
		}
	}
}

// Tick ends up to 50 expired games and returns how many it ended.
func (w *Sweeper) Tick(ctx context.Context) (int, error) {
	s := w.s
	now := s.d.Now()
	ids, err := s.d.Queries.ListExpiredGameIDs(ctx, store.ListExpiredGameIDsParams{
		Now: ptz(now), Exclude: w.backedOff(now), PageLimit: sweepBatch,
	})
	if err != nil {
		return 0, fmt.Errorf("list expired games: %w", err)
	}
	if len(ids) == 0 {
		return 0, nil
	}
	snap, err := s.d.Settings.Get(ctx) // before any transaction (ruling R8)
	if err != nil {
		return 0, fmt.Errorf("settings: %w", err)
	}
	var n int
	var errs []error
	for _, id := range ids {
		ok, err := w.sweepOne(ctx, id, snap, now)
		if err != nil {
			w.fail(uuidOf(id), now)
			errs = append(errs, fmt.Errorf("sweep game %s: %w", uuidOf(id), err))
			continue
		}
		w.succeed(uuidOf(id))
		if ok {
			n++
		}
	}
	return n, errors.Join(errs...)
}

// backedOff returns the games still waiting out a backoff at now, and forgets
// entries that expired long ago.
func (w *Sweeper) backedOff(now time.Time) []pgtype.UUID {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := []pgtype.UUID{}
	for id, b := range w.backoff {
		switch {
		case b.next.After(now):
			out = append(out, pg(id))
		case now.Sub(b.next) > forgetBackoffAfter:
			delete(w.backoff, id)
		}
	}
	return out
}

// fail records a failed sweep: wait min(2^n s, 60 s) before the next try.
func (w *Sweeper) fail(id uuid.UUID, now time.Time) {
	w.mu.Lock()
	defer w.mu.Unlock()
	b := w.backoff[id]
	b.n++
	wait := maxSweepBackoff
	if b.n < 6 { // 2^6 s already exceeds the cap
		wait = min(time.Duration(1<<b.n)*time.Second, maxSweepBackoff)
	}
	b.next = now.Add(wait)
	w.backoff[id] = b
}

func (w *Sweeper) succeed(id uuid.UUID) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.backoff, id)
}

func (w *Sweeper) sweepOne(ctx context.Context, id pgtype.UUID, snap settings.Snapshot, now time.Time) (bool, error) {
	s := w.s
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	g, err := store.New(tx).LockExpiredGame(ctx, store.LockExpiredGameParams{ID: id, Now: ptz(now)})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil // locked elsewhere, or no longer expired
	}
	if err != nil {
		return false, err
	}
	e, err := s.endIfExpired(ctx, tx, g, snap, now)
	if err != nil || e == nil {
		return false, err
	}
	if err := commit(ctx, tx); err != nil {
		return false, err
	}
	s.announceEnd(ctx, *e)
	return true, nil
}

// endIfExpired ends g when it is waiting or active and its deadline_at has
// passed at now. The caller holds the games row lock, commits and announces.
// It returns nil when the game is not expired.
//
// A waiting room and an active game before ply 2 are aborted; later the side
// to move loses on time (a draw if the winner cannot mate), its clock zeroed.
func (s *Service) endIfExpired(ctx context.Context, tx pgx.Tx, g store.Game, snap settings.Snapshot, now time.Time) (*ended, error) {
	if (g.Status != "waiting" && g.Status != "active") || !g.DeadlineAt.Valid || now.Before(g.DeadlineAt.Time) {
		return nil, nil
	}
	o := outcome{Status: "aborted", Termination: "aborted"}
	if g.Status == "active" && g.Ply >= 2 {
		board, _, err := s.replayMoves(ctx, store.New(tx), g.ID)
		if err != nil {
			return nil, err
		}
		loser := sideToMove(g)
		if loser == chessrules.White {
			g.WhiteMs = 0
		} else {
			g.BlackMs = 0
		}
		o = lossOutcome(loser, board.CanMate(loser.Opponent()), "timeout")
	}
	e, err := s.finish(ctx, tx, g, o, snap, now)
	if err != nil {
		return nil, err
	}
	return &e, nil
}

func sideToMove(g store.Game) chessrules.Color {
	if g.Ply%2 == 0 {
		return chessrules.White
	}
	return chessrules.Black
}

// rejectIfExpired is used by the action RPCs inside their locked transaction:
// when the game's deadline has passed it ends the game, commits, announces and
// returns the error to answer with (MsgFlagged for the side that ran out of
// time, MsgGameNotActive otherwise). It returns nil when not expired.
func (s *Service) rejectIfExpired(ctx context.Context, tx pgx.Tx, g store.Game, me uuid.UUID, snap settings.Snapshot, now time.Time) error {
	e, err := s.endIfExpired(ctx, tx, g, snap, now)
	if err != nil {
		return s.internal(err)
	}
	if e == nil {
		return nil
	}
	if err := commit(ctx, tx); err != nil {
		return s.internal(err)
	}
	s.announceEnd(ctx, *e)
	msg := apperr.MsgGameNotActive
	if g.Status == "active" && g.WhiteID.Valid && g.BlackID.Valid {
		mover := g.WhiteID
		if sideToMove(g) == chessrules.Black {
			mover = g.BlackID
		}
		if uuid.UUID(mover.Bytes) == me {
			msg = apperr.MsgFlagged
		}
	}
	return apperr.New(connect.CodeFailedPrecondition, msg)
}

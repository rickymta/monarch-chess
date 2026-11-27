package game

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

const (
	defaultAbandonInterval = time.Second
	offlineKeyTTL          = 24 * time.Hour
)

// AbandonWatcher tracks whether each active game's players are connected,
// publishes OpponentPresence on every transition and forfeits a player who
// stayed offline past the disconnect timeout.
type AbandonWatcher struct {
	s        *Service
	rdb      *redis.Client
	lock     *leader.Lock
	interval time.Duration
}

// NewAbandonWatcher returns an AbandonWatcher; interval <= 0 means 1 second.
func NewAbandonWatcher(s *Service, rdb *redis.Client, lock *leader.Lock, interval time.Duration) *AbandonWatcher {
	if interval <= 0 {
		interval = defaultAbandonInterval
	}
	return &AbandonWatcher{s: s, rdb: rdb, lock: lock, interval: interval}
}

// Name identifies the worker in logs and errors.
func (w *AbandonWatcher) Name() string { return "game abandon watcher" }

// Run ticks until ctx is cancelled. Tick errors are logged, never fatal.
func (w *AbandonWatcher) Run(ctx context.Context) error {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			rel, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			defer cancel()
			if err := w.lock.Release(rel); err != nil {
				w.s.d.Log.Error("game abandon watcher release leader", "err", err)
			}
			return nil
		case <-t.C:
			if err := w.Tick(ctx); err != nil && ctx.Err() == nil {
				w.s.d.Log.Error("game abandon watcher tick", "err", err)
			}
		}
	}
}

func offlineKey(gameID uuid.UUID, c chessrules.Color) string {
	return "game:offline:" + gameID.String() + ":" + sideName(c)
}

// presenceKey records that the side's offline transition was published, so
// the matching online event is published exactly once. It applies at every ply.
func presenceKey(gameID uuid.UUID, c chessrules.Color) string {
	return "game:presence:" + gameID.String() + ":" + sideName(c)
}

func sideName(c chessrules.Color) string {
	if c == chessrules.Black {
		return "black"
	}
	return "white"
}

// presenceKeys are every Redis key an active game may leave behind.
func presenceKeys(gameID uuid.UUID) []string {
	return []string{
		offlineKey(gameID, chessrules.White), offlineKey(gameID, chessrules.Black),
		presenceKey(gameID, chessrules.White), presenceKey(gameID, chessrules.Black),
	}
}

func protoColor(c chessrules.Color) monarchv1.Color {
	if c == chessrules.Black {
		return monarchv1.Color_COLOR_BLACK
	}
	return monarchv1.Color_COLOR_WHITE
}

// sideRead is one player's Redis state read in the tick's first pipeline.
type sideRead struct {
	gid         uuid.UUID
	color       chessrules.Color
	uid         uuid.UUID
	ply         int32
	presenceCmd *redis.IntCmd
	offlineCmd  *redis.StringCmd
}

// pending is a presence event to publish once the writes have landed.
type pending struct {
	gid    uuid.UUID
	color  chessrules.Color
	online bool
}

// Tick runs one presence pass over every active game. Only the leader runs;
// a watcher that does not hold the lock returns nil at once.
func (w *AbandonWatcher) Tick(ctx context.Context) error {
	s := w.s
	if ok, err := w.lock.Acquire(ctx); err != nil || !ok {
		return err
	}
	games, err := s.d.Queries.ListActiveGamesForPresence(ctx)
	if err != nil {
		return fmt.Errorf("list active games: %w", err)
	}
	if len(games) == 0 {
		return nil
	}
	ids := make([]uuid.UUID, 0, 2*len(games))
	for _, g := range games {
		ids = append(ids, uuidOf(g.WhiteID), uuidOf(g.BlackID))
	}
	online, err := realtime.OnlineMany(ctx, w.rdb, ids)
	if err != nil {
		return err
	}
	now := s.d.Now()

	// One pipeline reads both key kinds for every side.
	reads := make([]sideRead, 0, len(ids))
	rd := w.rdb.Pipeline()
	for _, g := range games {
		gid := uuidOf(g.ID)
		for _, c := range []chessrules.Color{chessrules.White, chessrules.Black} {
			uid := uuidOf(g.WhiteID)
			if c == chessrules.Black {
				uid = uuidOf(g.BlackID)
			}
			reads = append(reads, sideRead{
				gid: gid, color: c, uid: uid, ply: g.Ply,
				presenceCmd: rd.Exists(ctx, presenceKey(gid, c)),
				offlineCmd:  rd.Get(ctx, offlineKey(gid, c)),
			})
		}
	}
	if _, err := rd.Exec(ctx); err != nil && !errors.Is(err, redis.Nil) {
		return fmt.Errorf("read presence keys: %w", err)
	}

	var errs []error
	var events []pending
	type candidate struct {
		gid     uuid.UUID
		overdue [2]bool
		elapsed [2]time.Duration
	}
	var order []uuid.UUID
	cands := map[uuid.UUID]*candidate{}
	wr := w.rdb.Pipeline()
	writes := 0
	for _, r := range reads {
		if err := r.presenceCmd.Err(); err != nil {
			errs = append(errs, fmt.Errorf("presence game %s: %w", r.gid, err))
			continue
		}
		hasPresence := r.presenceCmd.Val() > 0
		offlineVal, err := r.offlineCmd.Result()
		hasOffline := err == nil
		if err != nil && !errors.Is(err, redis.Nil) {
			errs = append(errs, fmt.Errorf("presence game %s: %w", r.gid, err))
			continue
		}
		if online[r.uid] {
			if hasOffline {
				wr.Del(ctx, offlineKey(r.gid, r.color))
				writes++
			}
			if hasPresence {
				wr.Del(ctx, presenceKey(r.gid, r.color))
				writes++
				events = append(events, pending{r.gid, r.color, true})
			}
			continue
		}
		if !hasPresence {
			wr.Set(ctx, presenceKey(r.gid, r.color), "1", offlineKeyTTL)
			writes++
			events = append(events, pending{r.gid, r.color, false})
		}
		// The abandon window only counts from ply >= 2 (the first-move
		// timeout covers earlier plies); presence events do not wait.
		if r.ply < 2 {
			continue
		}
		if !hasOffline {
			wr.Set(ctx, offlineKey(r.gid, r.color), strconv.FormatInt(now.UnixMilli(), 10), offlineKeyTTL)
			writes++
			continue
		}
		ms, err := strconv.ParseInt(offlineVal, 10, 64)
		if err != nil {
			errs = append(errs, fmt.Errorf("offline key game %s: %w", r.gid, err))
			continue
		}
		c := cands[r.gid]
		if c == nil {
			c = &candidate{gid: r.gid}
			cands[r.gid] = c
			order = append(order, r.gid)
		}
		idx := 0
		if r.color == chessrules.Black {
			idx = 1
		}
		c.elapsed[idx] = now.Sub(time.UnixMilli(ms))
		c.overdue[idx] = true // narrowed against the timeout below
	}
	if writes > 0 {
		if _, err := wr.Exec(ctx); err != nil {
			return errors.Join(append(errs, fmt.Errorf("write presence keys: %w", err))...)
		}
	}
	for _, e := range events {
		w.publishPresence(ctx, e.gid, e.color, e.online)
	}
	if len(order) == 0 {
		return errors.Join(errs...)
	}
	snap, err := s.d.Settings.Get(ctx) // before any transaction (ruling R8)
	if err != nil {
		return errors.Join(append(errs, fmt.Errorf("settings: %w", err))...)
	}
	for _, gid := range order {
		c := cands[gid]
		for i := range c.overdue {
			c.overdue[i] = c.overdue[i] && c.elapsed[i] >= snap.DisconnectTimeout
		}
		if c.overdue[0] || c.overdue[1] {
			if err := w.forfeit(ctx, gid, c.overdue, snap, now); err != nil {
				errs = append(errs, fmt.Errorf("forfeit game %s: %w", gid, err))
			}
		}
	}
	return errors.Join(errs...)
}

func (w *AbandonWatcher) publishPresence(ctx context.Context, gid uuid.UUID, c chessrules.Color, online bool) {
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_OpponentPresence{
		OpponentPresence: &monarchv1.OpponentPresence{GameId: gid.String(), Online: online, Color: protoColor(c)},
	}}
	if err := w.s.d.Bus.Publish(context.WithoutCancel(ctx), realtime.GameTopic(gid), ev); err != nil {
		w.s.d.Log.Error("publish OpponentPresence", "err", err, "game", gid)
	}
}

// forfeit ends the game against an overdue side (the side to move when both
// are overdue). A game whose deadline has also passed ends by timeout first.
func (w *AbandonWatcher) forfeit(ctx context.Context, id [16]byte, overdue [2]bool, snap settings.Snapshot, now time.Time) error {
	s := w.s
	gid := uuid.UUID(id)
	// Re-check presence right before locking: a player who reconnected since
	// the tick read it must not be forfeited.
	seats, err := s.d.Queries.GetGameByID(ctx, pg(gid))
	if err != nil {
		return err
	}
	for i, c := range []chessrules.Color{chessrules.White, chessrules.Black} {
		if !overdue[i] {
			continue
		}
		g := seats
		uid := uuidOf(g.WhiteID)
		if c == chessrules.Black {
			uid = uuidOf(g.BlackID)
		}
		on, err := realtime.Online(ctx, w.rdb, uid)
		if err != nil {
			return err
		}
		if on {
			overdue[i] = false
			if err := w.rdb.Del(ctx, offlineKey(gid, c)).Err(); err != nil {
				return err
			}
		}
	}
	if !overdue[0] && !overdue[1] {
		return nil
	}
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	g, err := store.New(tx).LockGameByID(ctx, pg(uuid.UUID(id)))
	if err != nil {
		return err
	}
	if g.Status != "active" || g.Ply < 2 {
		return nil
	}
	e, err := s.endIfExpired(ctx, tx, g, snap, now)
	if err != nil {
		return err
	}
	if e == nil {
		loser := chessrules.White
		switch {
		case overdue[0] && overdue[1]:
			loser = sideToMove(g)
		case overdue[1]:
			loser = chessrules.Black
		}
		e, err = w.abandonEnd(ctx, tx, g, loser, snap, now)
		if err != nil {
			return err
		}
	}
	if err := commit(ctx, tx); err != nil {
		return err
	}
	s.announceEnd(ctx, *e)
	return nil
}

func (w *AbandonWatcher) abandonEnd(ctx context.Context, tx pgx.Tx, g store.Game, loser chessrules.Color, snap settings.Snapshot, now time.Time) (*ended, error) {
	board, _, err := w.s.replayMoves(ctx, store.New(tx), g.ID)
	if err != nil {
		return nil, err
	}
	e, err := w.s.finish(ctx, tx, g, lossOutcome(loser, board.CanMate(loser.Opponent()), "abandon"), snap, now)
	if err != nil {
		return nil, err
	}
	return &e, nil
}

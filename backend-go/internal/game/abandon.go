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
	interval time.Duration
}

// NewAbandonWatcher returns an AbandonWatcher; interval <= 0 means 1 second.
func NewAbandonWatcher(s *Service, rdb *redis.Client, interval time.Duration) *AbandonWatcher {
	if interval <= 0 {
		interval = defaultAbandonInterval
	}
	return &AbandonWatcher{s: s, rdb: rdb, interval: interval}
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
			return nil
		case <-t.C:
			if err := w.Tick(ctx); err != nil && ctx.Err() == nil {
				w.s.d.Log.Error("game abandon watcher tick", "err", err)
			}
		}
	}
}

func offlineKey(gameID uuid.UUID, c chessrules.Color) string {
	side := "white"
	if c == chessrules.Black {
		side = "black"
	}
	return "game:offline:" + gameID.String() + ":" + side
}

func protoColor(c chessrules.Color) monarchv1.Color {
	if c == chessrules.Black {
		return monarchv1.Color_COLOR_BLACK
	}
	return monarchv1.Color_COLOR_WHITE
}

// Tick runs one presence pass over every active game.
func (w *AbandonWatcher) Tick(ctx context.Context) error {
	s := w.s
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
	var snap settings.Snapshot
	var haveSnap bool
	var errs []error
	for _, g := range games {
		gid := uuidOf(g.ID)
		var overdue [2]bool
		for i, c := range []chessrules.Color{chessrules.White, chessrules.Black} {
			uid := uuidOf(g.WhiteID)
			if c == chessrules.Black {
				uid = uuidOf(g.BlackID)
			}
			if online[uid] {
				w.markOnline(ctx, gid, c)
				continue
			}
			// The abandon window only counts from ply >= 2 (the first-move
			// timeout covers earlier plies), so no marker and no presence
			// event is recorded before then.
			if g.Ply < 2 {
				continue
			}
			since, first, err := w.markOffline(ctx, gid, c, now)
			if err != nil {
				errs = append(errs, fmt.Errorf("presence game %s: %w", gid, err))
				continue
			}
			if first {
				continue
			}
			if !haveSnap {
				if snap, err = s.d.Settings.Get(ctx); err != nil { // before any transaction (ruling R8)
					return fmt.Errorf("settings: %w", err)
				}
				haveSnap = true
			}
			overdue[i] = now.Sub(since) >= snap.DisconnectTimeout
		}
		if overdue[0] || overdue[1] {
			if err := w.forfeit(ctx, g.ID.Bytes, overdue, snap, now); err != nil {
				errs = append(errs, fmt.Errorf("forfeit game %s: %w", gid, err))
			}
		}
	}
	return errors.Join(errs...)
}

// markOffline records the first offline moment (SET NX) and publishes the
// transition when this call won. It returns the recorded since time.
func (w *AbandonWatcher) markOffline(ctx context.Context, gid uuid.UUID, c chessrules.Color, now time.Time) (since time.Time, first bool, err error) {
	key := offlineKey(gid, c)
	first, err = w.rdb.SetNX(ctx, key, strconv.FormatInt(now.UnixMilli(), 10), offlineKeyTTL).Result()
	if err != nil {
		return time.Time{}, false, err
	}
	if first {
		w.publishPresence(ctx, gid, c, false)
		return now, true, nil
	}
	v, err := w.rdb.Get(ctx, key).Result()
	if errors.Is(err, redis.Nil) { // cleared concurrently; the next tick decides
		return now, true, nil
	}
	if err != nil {
		return time.Time{}, false, err
	}
	ms, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return time.Time{}, false, fmt.Errorf("offline key %s: %w", key, err)
	}
	return time.UnixMilli(ms), false, nil
}

// markOnline clears the offline marker and publishes the transition when this
// call removed it.
func (w *AbandonWatcher) markOnline(ctx context.Context, gid uuid.UUID, c chessrules.Color) {
	n, err := w.rdb.Del(ctx, offlineKey(gid, c)).Result()
	if err != nil {
		w.s.d.Log.Error("clear offline key", "err", err, "game", gid)
		return
	}
	if n == 1 {
		w.publishPresence(ctx, gid, c, true)
	}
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
	gid := uuid.UUID(id)
	for _, c := range []chessrules.Color{chessrules.White, chessrules.Black} {
		if err := w.rdb.Del(context.WithoutCancel(ctx), offlineKey(gid, c)).Err(); err != nil {
			s.d.Log.Error("clear offline key", "err", err, "game", gid)
		}
	}
	return nil
}

func (w *AbandonWatcher) abandonEnd(ctx context.Context, tx pgx.Tx, g store.Game, loser chessrules.Color, snap settings.Snapshot, now time.Time) (*ended, error) {
	moves, err := store.New(tx).ListGameMoves(ctx, g.ID)
	if err != nil {
		return nil, err
	}
	ucis := make([]string, len(moves))
	for i, m := range moves {
		ucis[i] = m.Uci
	}
	board, err := chessrules.Replay(ucis)
	if err != nil {
		return nil, err
	}
	e, err := w.s.finish(ctx, tx, g, lossOutcome(loser, board.CanMate(loser.Opponent()), "abandon"), snap, now)
	if err != nil {
		return nil, err
	}
	return &e, nil
}

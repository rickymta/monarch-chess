package matchmaking

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/game"
	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
)

const (
	defaultInterval = 500 * time.Millisecond
	// offlineDrop is how long a queued player may be continuously offline
	// before leaving the queue.
	offlineDrop = 10 * time.Second
	// statusEvery is the QueueStatus period in waited seconds.
	statusEvery = 5 * time.Second
)

// WorkerDeps are the Worker dependencies.
type WorkerDeps struct {
	Queue    *Queue
	Game     *game.Service
	Bus      *realtime.Bus
	Settings *settings.Store
	Redis    *redis.Client
	Lock     *leader.Lock
	Now      func() time.Time
	Log      *slog.Logger
}

// Worker pairs queued players. Only the leader instance acts on a tick.
type Worker struct {
	d        WorkerDeps
	interval time.Duration

	mu sync.Mutex // serialises Tick and guards buckets
	// buckets holds floor(waited/5s) of the last QueueStatus per user. It lives
	// in the leader's memory: a new leader starts silently and resumes next bucket.
	buckets map[uuid.UUID]int64
	// offline holds, per queued user, the first tick time at which they were
	// seen without presence. A new leader restarts counting. The entry is
	// cleared when the user is seen online or leaves the queue, so only
	// continuous absence counts (a reload or brief blip does not evict).
	offline map[uuid.UUID]time.Time

	afterClaim func() // test hook, called after a successful Claim
}

// NewWorker returns a Worker; interval <= 0 means 500 ms, nil Now and Log get defaults.
func NewWorker(d WorkerDeps, interval time.Duration) *Worker {
	if interval <= 0 {
		interval = defaultInterval
	}
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Worker{d: d, interval: interval, buckets: map[uuid.UUID]int64{}, offline: map[uuid.UUID]time.Time{}}
}

// Name identifies the worker in logs and errors.
func (w *Worker) Name() string { return "matchmaking worker" }

// Run ticks until ctx is cancelled and then gives up the leader lock. Tick
// errors are logged, never fatal.
func (w *Worker) Run(ctx context.Context) error {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			rel, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			defer cancel()
			if err := w.d.Lock.Release(rel); err != nil {
				w.d.Log.Error("matchmaking worker release leader", "err", err)
			}
			return nil
		case <-t.C:
			if err := w.Tick(ctx); err != nil && ctx.Err() == nil {
				w.d.Log.Error("matchmaking worker tick", "err", err)
			}
		}
	}
}

func pairKey(a, b uuid.UUID) string {
	if a.String() > b.String() {
		a, b = b, a
	}
	return "mm:pair:" + a.String() + ":" + b.String()
}

func (w *Worker) publish(ctx context.Context, id uuid.UUID, qs *monarchv1.QueueStatus) {
	publishStatus(ctx, w.d.Bus, w.d.Log, id, qs)
}

// Tick runs one matching pass over every pool.
func (w *Worker) Tick(ctx context.Context) error {
	if ok, err := w.d.Lock.Acquire(ctx); err != nil || !ok {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	snap, err := w.d.Settings.Get(ctx) // before any transaction
	if err != nil {
		return fmt.Errorf("settings: %w", err)
	}
	if snap.Maintenance {
		gone, err := w.d.Queue.Clear(ctx)
		if err != nil {
			return fmt.Errorf("clear queues: %w", err)
		}
		for _, id := range gone {
			w.publish(ctx, id, &monarchv1.QueueStatus{InQueue: false})
		}
		clear(w.buckets)
		clear(w.offline)
		return nil
	}
	pools, err := w.d.Queue.Pools(ctx)
	if err != nil {
		return fmt.Errorf("list pools: %w", err)
	}
	now := w.d.Now()
	var errs []error
	seen := map[uuid.UUID]bool{}
	for _, pool := range pools {
		if err := w.tickPool(ctx, pool, snap, now, seen); err != nil {
			errs = append(errs, fmt.Errorf("pool %s: %w", pool.Key(), err))
		}
	}
	for id := range w.buckets {
		if !seen[id] {
			delete(w.buckets, id)
		}
	}
	for id := range w.offline {
		if !seen[id] {
			delete(w.offline, id)
		}
	}
	return errors.Join(errs...)
}

func (w *Worker) tickPool(ctx context.Context, pool Pool, snap settings.Snapshot, now time.Time, seen map[uuid.UUID]bool) error {
	entries, err := w.d.Queue.List(ctx, pool)
	if err != nil {
		return err
	}
	if !snap.Allows(pool.TC) {
		// The time control was removed by an admin: empty the pool, never match in it.
		var errs []error
		for _, e := range entries {
			left, err := w.d.Queue.Leave(ctx, e.UserID)
			if err != nil {
				errs = append(errs, err)
				continue
			}
			if left {
				w.publish(ctx, e.UserID, &monarchv1.QueueStatus{InQueue: false})
			}
			delete(w.offline, e.UserID)
			delete(w.buckets, e.UserID)
		}
		return errors.Join(errs...)
	}
	ids := make([]uuid.UUID, len(entries))
	for i, e := range entries {
		ids[i] = e.UserID
	}
	online, err := realtime.OnlineMany(ctx, w.d.Redis, ids)
	if err != nil {
		return err
	}
	var errs []error
	waiting := make([]Entry, 0, len(entries)) // still queued after drops
	var ready []Entry                         // waiting and online: may be paired
	for _, e := range entries {
		since := now
		if online[e.UserID] {
			delete(w.offline, e.UserID)
		} else if t, ok := w.offline[e.UserID]; ok {
			since = t
		} else {
			w.offline[e.UserID] = now
		}
		if !online[e.UserID] && now.Sub(since) >= offlineDrop {
			left, err := w.d.Queue.Leave(ctx, e.UserID)
			if err != nil {
				errs = append(errs, err)
				waiting = append(waiting, e)
				continue
			}
			if left {
				w.publish(ctx, e.UserID, &monarchv1.QueueStatus{InQueue: false})
			}
			delete(w.offline, e.UserID)
			continue
		}
		waiting = append(waiting, e)
		if online[e.UserID] {
			ready = append(ready, e)
		}
	}

	params := ParamsFrom(snap)
	cooling, err := w.cooldowns(ctx, ready, now, params)
	if err != nil {
		return errors.Join(append(errs, err)...)
	}
	blocked := func(a, b uuid.UUID) bool { return cooling[pairKey(a, b)] }
	matched := map[uuid.UUID]bool{}
	for _, p := range Pair(ready, now, params, blocked) {
		a, b := p[0], p[1]
		matched[a.UserID], matched[b.UserID] = true, true
		w.startPair(ctx, pool, a, b, snap, now)
	}

	// Periodic status for whoever keeps waiting.
	var rest []Entry
	for _, e := range waiting {
		if !matched[e.UserID] {
			rest = append(rest, e)
		}
	}
	for _, e := range rest {
		seen[e.UserID] = true
		bucket := int64(now.Sub(e.JoinedAt) / statusEvery)
		if now.Before(e.JoinedAt) {
			bucket = 0
		}
		prev, known := w.buckets[e.UserID]
		w.buckets[e.UserID] = bucket
		if known && bucket != prev {
			w.publish(ctx, e.UserID, &monarchv1.QueueStatus{
				InQueue: true, WaitedSeconds: waited(e, now), PlayersInPool: uint32(len(rest)),
				TimeControl: tcProto(pool.TC), Rated: pool.Rated,
			})
		}
	}
	return errors.Join(errs...)
}

// cooldowns reads, in one MGET, the rematch keys of every pair that Pair could
// consider, and reports which are still cooling down at now. The key value is
// the expiry in Go-clock milliseconds, so the injected clock decides; the PX
// on the key only reclaims memory.
func (w *Worker) cooldowns(ctx context.Context, entries []Entry, now time.Time, p Params) (map[string]bool, error) {
	var keys []string
	for i, x := range entries {
		for _, y := range entries[i+1:] {
			wait := waitedFor(x, now)
			if o := waitedFor(y, now); o > wait {
				wait = o
			}
			if rng, unl := Window(wait, p); unl || absInt(x.Rating-y.Rating) <= rng {
				keys = append(keys, pairKey(x.UserID, y.UserID))
			}
		}
	}
	out := map[string]bool{}
	if len(keys) == 0 {
		return out, nil
	}
	vals, err := w.d.Redis.MGet(ctx, keys...).Result()
	if err != nil {
		return nil, fmt.Errorf("read rematch cooldowns: %w", err)
	}
	for i, v := range vals {
		s, ok := v.(string)
		if !ok {
			continue
		}
		if until, err := strconv.ParseInt(s, 10, 64); err == nil && until > now.UnixMilli() {
			out[keys[i]] = true
		}
	}
	return out, nil
}

// startPair claims the pair and starts their game; failures requeue whoever
// is still eligible. It never returns an error: each outcome is logged or
// reported to the players.
func (w *Worker) startPair(ctx context.Context, pool Pool, a, b Entry, snap settings.Snapshot, now time.Time) {
	// Once the pair may have left the queue, finish the job even if the tick
	// is cancelled (shutdown): otherwise both players would vanish.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	claimed, err := w.d.Queue.Claim(ctx, pool, a.UserID, b.UserID)
	if err != nil {
		// The script may have run although the client saw an error; Requeue is
		// a no-op for anyone still queued.
		w.d.Log.Error("matchmaking claim", "err", err)
		w.requeue(ctx, pool, a)
		w.requeue(ctx, pool, b)
		return
	}
	if !claimed {
		return // another worker or a leave got there first
	}
	if w.afterClaim != nil {
		w.afterClaim()
	}
	if older(b, a) { // the first to join the queue plays white
		a, b = b, a
	}
	_, err = w.d.Game.StartMatch(ctx, game.MatchRequest{A: a.UserID, B: b.UserID, TC: pool.TC, Rated: pool.Rated}, snap)
	var un game.ErrUnavailable
	switch {
	case err == nil:
		if snap.MMRematchCooldown > 0 {
			val := strconv.FormatInt(now.Add(snap.MMRematchCooldown).UnixMilli(), 10)
			if err := w.d.Redis.Set(ctx, pairKey(a.UserID, b.UserID), val, snap.MMRematchCooldown).Err(); err != nil {
				w.d.Log.Error("matchmaking set rematch cooldown", "err", err)
			}
		}
	case errors.As(err, &un):
		out := map[uuid.UUID]bool{}
		for _, id := range un.Users {
			out[id] = true
		}
		for _, e := range []Entry{a, b} {
			if out[e.UserID] {
				w.publish(ctx, e.UserID, &monarchv1.QueueStatus{InQueue: false})
			} else {
				w.requeue(ctx, pool, e)
			}
		}
	default:
		w.d.Log.Error("matchmaking start match", "err", err, "a", a.UserID, "b", b.UserID)
		w.requeue(ctx, pool, a)
		w.requeue(ctx, pool, b)
	}
}

// requeue restores e with its original join time; it does nothing when the
// user queued again in the meantime.
func (w *Worker) requeue(ctx context.Context, pool Pool, e Entry) {
	if _, err := w.d.Queue.Requeue(ctx, pool, e); err != nil {
		w.d.Log.Error("matchmaking requeue", "err", err, "user", e.UserID)
		// Never leave the client showing "searching" for a queue entry we lost.
		w.publish(ctx, e.UserID, &monarchv1.QueueStatus{InQueue: false})
	}
}

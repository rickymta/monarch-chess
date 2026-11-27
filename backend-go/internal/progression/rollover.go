package progression

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/items"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

const (
	defaultRolloverInterval = time.Minute
	rolloverAttempts        = 3
)

// RolloverWorker closes expired seasons, grants season rewards and opens the
// next season. It is the owner of season creation.
type RolloverWorker struct {
	d        Deps
	interval time.Duration
}

// NewRolloverWorker returns a RolloverWorker; interval <= 0 means 1 minute.
func NewRolloverWorker(d Deps, interval time.Duration) *RolloverWorker {
	if interval <= 0 {
		interval = defaultRolloverInterval
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &RolloverWorker{d: d, interval: interval}
}

// Name identifies the worker in logs and errors.
func (w *RolloverWorker) Name() string { return "season rollover" }

// Run ticks until ctx is cancelled. Tick errors are logged, never fatal.
// It ticks once immediately so a restart never waits a full interval.
func (w *RolloverWorker) Run(ctx context.Context) error {
	tick := func() {
		if _, err := w.Tick(ctx); err != nil && ctx.Err() == nil {
			w.d.Log.Error("season rollover tick", "err", err)
		}
	}
	tick()
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
			tick()
		}
	}
}

// granted is one item a user newly owns after the rollover.
type granted struct {
	user uuid.UUID
	item string
	ref  string
}

// Tick creates the first season, or rolls an expired one over. It reports
// whether this call performed a rollover.
func (w *RolloverWorker) Tick(ctx context.Context) (rolled bool, err error) {
	now := w.d.Now()
	active, err := w.d.Queries.GetActiveSeason(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		id, start, end := SeasonFor(now)
		if err := w.d.Queries.InsertActiveSeason(ctx, store.InsertActiveSeasonParams{ID: id, StartsAt: ts(start), EndsAt: ts(end)}); err != nil {
			return false, fmt.Errorf("create season: %w", err)
		}
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("get active season: %w", err)
	}
	if active.EndsAt.Time.After(now) {
		return false, nil
	}
	snap, err := w.d.Settings.Get(ctx) // before any transaction
	if err != nil {
		return false, fmt.Errorf("settings: %w", err)
	}
	for range rolloverAttempts {
		done, again, newID, grants, err := w.rollOnce(ctx, snap, now)
		if err != nil {
			return false, err
		}
		if again {
			continue
		}
		if done {
			w.publish(ctx, newID, grants)
		}
		return done, nil
	}
	return false, errors.New("season rollover: ranks kept changing, will retry")
}

func banned(until pgtype.Timestamptz, now time.Time) bool {
	if !until.Valid {
		return false
	}
	switch until.InfinityModifier {
	case pgtype.Infinity:
		return true
	case pgtype.NegativeInfinity:
		return false
	}
	return until.Time.After(now)
}

// rollOnce runs one rollover transaction. again means the set of ranked users
// grew after it was locked and the attempt was abandoned.
//
// Lock order (must match the progression worker, which holds users FOR NO KEY UPDATE
// and then waits for seasons FOR SHARE): users ascending id, then the seasons
// row, never the reverse. Inserting item_grants takes a KEY SHARE lock on the
// users row through the foreign key, which conflicts with FOR UPDATE (not with FOR NO KEY UPDATE); taking
// seasons FOR NO KEY UPDATE first and granting afterwards could therefore deadlock
// with that worker. So: (1) lock the users of the closing season's ranks;
// (2) lock the seasons row and re-check it is still active; (3) read the now
// stable season_ranks and grant; (4) close it and open the next season.
func (w *RolloverWorker) rollOnce(ctx context.Context, snap settings.Snapshot, now time.Time) (done, again bool, newID string, grants []granted, err error) {
	tx, err := w.d.Pool.Begin(ctx)
	if err != nil {
		return false, false, "", nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	active, err := q.GetActiveSeason(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, false, "", nil, nil // someone else rolled it over
	}
	if err != nil {
		return false, false, "", nil, fmt.Errorf("get active season: %w", err)
	}
	if active.EndsAt.Time.After(now) {
		return false, false, "", nil, nil
	}

	locked, err := q.LockSeasonUsers(ctx, active.ID)
	if err != nil {
		return false, false, "", nil, fmt.Errorf("lock users: %w", err)
	}
	bannedBy := make(map[pgtype.UUID]bool, len(locked))
	for _, u := range locked {
		bannedBy[u.ID] = u.DeletedAt.Valid || banned(u.BannedUntil, now) // soft-deleted users get no rewards
	}

	season, err := q.GetSeasonForUpdate(ctx, active.ID)
	if err != nil {
		return false, false, "", nil, fmt.Errorf("lock season: %w", err)
	}
	if season.Status != "active" || season.EndsAt.Time.After(now) {
		return false, false, "", nil, nil
	}

	ranks, err := q.ListSeasonRanks(ctx, season.ID)
	if err != nil {
		return false, false, "", nil, fmt.Errorf("list season ranks: %w", err)
	}
	for _, r := range ranks {
		if _, ok := bannedBy[r.UserID]; !ok {
			return false, true, "", nil, nil // a rank row appeared after the users were locked
		}
	}

	for _, r := range ranks {
		if int(r.Games) < snap.SeasonMinGames || bannedBy[r.UserID] {
			continue
		}
		uid := uuid.UUID(r.UserID.Bytes)
		for _, tier := range RewardTiers(int(r.PeakPoints)) {
			item := snap.SeasonRewards[tier.Key()]
			if item == "" {
				continue
			}
			ref := fmt.Sprintf("season:%s:%s:%s", season.ID, r.Category, tier.Key())
			fresh, err := items.Grant(ctx, q, uid, item, ref, now)
			if err != nil {
				return false, false, "", nil, err
			}
			if fresh {
				grants = append(grants, granted{user: uid, item: item, ref: ref})
			}
		}
	}

	if err := q.CloseSeason(ctx, store.CloseSeasonParams{ID: season.ID, Now: ts(now)}); err != nil {
		return false, false, "", nil, fmt.Errorf("close season: %w", err)
	}
	nextID, start, end := SeasonFor(season.EndsAt.Time)
	if err := q.InsertNextSeason(ctx, store.InsertNextSeasonParams{ID: nextID, StartsAt: ts(start), EndsAt: ts(end)}); err != nil {
		return false, false, "", nil, fmt.Errorf("create next season: %w", err)
	}
	if err := commit(ctx, tx); err != nil {
		return false, false, "", nil, fmt.Errorf("commit: %w", err)
	}
	return true, false, nextID, grants, nil
}

// publish pushes the announcement and rewards after commit; failures are logged only.
func (w *RolloverWorker) publish(ctx context.Context, newID string, grants []granted) {
	if w.d.Bus == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	ann := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_Announcement{Announcement: &monarchv1.Announcement{
		Message: fmt.Sprintf(apperr.MsgSeasonStartedFmt, newID),
	}}}
	if err := w.d.Bus.Publish(ctx, realtime.SystemTopic, ann); err != nil {
		w.d.Log.Error("publish season Announcement", "err", err)
	}
	for _, g := range grants {
		ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_RewardGranted{RewardGranted: &monarchv1.RewardGranted{ItemId: g.item, SourceRef: g.ref}}}
		if err := w.d.Bus.Publish(ctx, realtime.UserTopic(g.user), ev); err != nil {
			w.d.Log.Error("publish RewardGranted", "err", err, "user", g.user)
		}
	}
}

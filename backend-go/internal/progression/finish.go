package progression

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/items"
	"monarch/backend/internal/points"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// side is one player's state while a finished game is processed.
type side struct {
	id      uuid.UUID
	res     Result
	oldXP   int64
	ev      *monarchv1.ProgressionUpdated
	granted []string // item ids newly owned, in grant order
	refs    []string // source_ref of each granted item

	// rank state
	pre    int
	start  int
	exists bool
	counts bool
}

func commit(ctx context.Context, tx pgx.Tx) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return tx.Commit(ctx)
}

// processOne handles one outbox row in its own transaction. It returns false
// when the row is locked elsewhere or already processed.
func (w *Worker) processOne(ctx context.Context, gameID pgtype.UUID, snap settings.Snapshot, now time.Time) (bool, error) {
	tx, err := w.d.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	if _, err := q.LockProgressionOutbox(ctx, store.LockProgressionOutboxParams{GameID: gameID, Kind: kindFinish, Now: ts(now), MaxAttempts: MaxAttempts}); errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	} else if err != nil {
		return false, fmt.Errorf("lock outbox: %w", err)
	}
	g, err := q.GetGameByID(ctx, gameID)
	if err != nil {
		return false, fmt.Errorf("get game: %w", err)
	}
	var sides []*side
	// An annulled game never counted: skip it (the annul row then has nothing to reverse).
	if g.Status == "finished" && g.Termination.String != "annulled" && g.WhiteID.Valid && g.BlackID.Valid {
		sides, err = w.apply(ctx, q, g, snap, now)
		if errors.Is(err, errSeasonNotReady) {
			_ = tx.Rollback(ctx)
			// Retry later without burning an attempt; XP is deferred too so the game is processed atomically.
			dctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			if derr := w.d.Queries.DeferProgressionOutbox(dctx, store.DeferProgressionOutboxParams{GameID: gameID, Kind: kindFinish, NextAttemptAt: ts(now.Add(notReadyDelay))}); derr != nil {
				return false, derr
			}
			return false, nil
		}
		if err != nil {
			return false, err
		}
	}
	if err := q.MarkProgressionProcessed(ctx, store.MarkProgressionProcessedParams{GameID: gameID, Kind: kindFinish, Now: ts(now)}); err != nil {
		return false, fmt.Errorf("mark processed: %w", err)
	}
	if err := commit(ctx, tx); err != nil {
		return false, fmt.Errorf("commit: %w", err)
	}
	w.publish(ctx, sides)
	return true, nil
}

func resultFor(g store.Game, white bool) Result {
	switch g.Result.String {
	case "1-0":
		if white {
			return Win
		}
		return Loss
	case "0-1":
		if white {
			return Loss
		}
		return Win
	}
	return Draw
}

// apply computes XP, level rewards and rank for both players. Locks: users by
// ascending id, then season_ranks by ascending user_id.
func (w *Worker) apply(ctx context.Context, q *store.Queries, g store.Game, snap settings.Snapshot, now time.Time) ([]*side, error) {
	params := ParamsFrom(snap)
	white, black := uuid.UUID(g.WhiteID.Bytes), uuid.UUID(g.BlackID.Bytes)
	sides := []*side{
		{id: white, res: resultFor(g, true)},
		{id: black, res: resultFor(g, false)},
	}
	sort.Slice(sides, func(i, j int) bool { return compareID(sides[i].id, sides[j].id) < 0 })

	for _, s := range sides {
		u, err := q.LockUserRow(ctx, pg(s.id))
		if err != nil {
			return nil, fmt.Errorf("lock user: %w", err)
		}
		s.oldXP = u.Xp
	}

	dayStart := points.DayStartVN(now)
	for _, s := range sides {
		xp := XPForGame(s.res, g.Termination.String, int(g.Ply), params)
		got, err := q.SumUserXPSince(ctx, store.SumUserXPSinceParams{UserID: pg(s.id), Since: ts(dayStart)})
		if err != nil {
			return nil, fmt.Errorf("sum xp: %w", err)
		}
		xp = max(0, min(xp, snap.DailyXPCap-int(got)))
		n, err := q.InsertXPAward(ctx, store.InsertXPAwardParams{GameID: g.ID, UserID: pg(s.id), Xp: int32(xp), Now: ts(now)})
		if err != nil {
			return nil, fmt.Errorf("insert xp award: %w", err)
		}
		newXP := s.oldXP
		if n == 0 {
			xp = 0 // already awarded for this game
		} else if xp > 0 {
			if newXP, err = q.AddUserXP(ctx, store.AddUserXPParams{ID: pg(s.id), Xp: int64(xp)}); err != nil {
				return nil, fmt.Errorf("add xp: %w", err)
			}
		}
		oldLevel, _, _ := LevelForXP(s.oldXP)
		level, _, _ := LevelForXP(newXP)
		s.ev = &monarchv1.ProgressionUpdated{
			GameId: uuid.UUID(g.ID.Bytes).String(), XpGained: int64(xp), Level: uint32(level), LevelUp: level > oldLevel,
		}
		for _, lr := range snap.LevelRewards {
			if lr.Level > level {
				continue
			}
			ref := fmt.Sprintf("level:%d", lr.Level)
			fresh, err := items.Grant(ctx, q, s.id, lr.ItemID, ref, now)
			if err != nil {
				return nil, err
			}
			if fresh {
				s.granted = append(s.granted, lr.ItemID)
				s.refs = append(s.refs, ref)
			}
		}
		s.ev.GrantedItemIds = s.granted
	}

	if g.Rated && g.Category.Valid && RankCounts(g.Termination.String, int(g.Ply), params) {
		if err := w.applyRank(ctx, q, g, sides, snap, params, now); err != nil {
			return nil, err
		}
	}
	return sides, nil
}

func compareID(a, b uuid.UUID) int {
	for i := range a {
		if a[i] != b[i] {
			if a[i] < b[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}

// errSeasonNotReady means the game's season does not exist yet because the
// previous one has not been rolled over; the whole row is retried later.
var errSeasonNotReady = errors.New("season not ready")

const notReadyDelay = 5 * time.Second

// rankSeason returns the season a game's rank counts in, or "" when the game
// does not count (closed or long-gone season). It takes FOR SHARE on the
// seasons row so a concurrent rollover (FOR NO KEY UPDATE) cannot close the season
// under us. Lock order: outbox, users asc, seasons, season_ranks asc.
func (w *Worker) rankSeason(ctx context.Context, q *store.Queries, g store.Game, now time.Time) (string, error) {
	ended := now
	if g.EndedAt.Valid {
		ended = g.EndedAt.Time
	}
	id, start, end := SeasonFor(ended)
	s, err := q.GetSeasonForShare(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		active, aerr := q.GetActiveSeason(ctx)
		switch {
		case aerr == nil:
			if active.ID < id {
				return "", errSeasonNotReady // the rollover has not happened yet
			}
			w.d.Log.Info("progression: no season for game, rank skipped", "game", uuid.UUID(g.ID.Bytes), "season", id)
			return "", nil
		case !errors.Is(aerr, pgx.ErrNoRows):
			return "", aerr
		}
		if cur, _, _ := SeasonFor(now); id != cur {
			w.d.Log.Info("progression: no season for game, rank skipped", "game", uuid.UUID(g.ID.Bytes), "season", id)
			return "", nil
		}
		if err := q.InsertActiveSeason(ctx, store.InsertActiveSeasonParams{ID: id, StartsAt: ts(start), EndsAt: ts(end)}); err != nil {
			return "", fmt.Errorf("create season: %w", err)
		}
		return id, nil
	}
	if err != nil {
		return "", fmt.Errorf("get season: %w", err)
	}
	if s.Status != "active" {
		w.d.Log.Info("progression: game ended in closed season, rank skipped", "game", uuid.UUID(g.ID.Bytes), "season", id)
		return "", nil
	}
	return id, nil
}

func (w *Worker) applyRank(ctx context.Context, q *store.Queries, g store.Game, sides []*side, snap settings.Snapshot, params Params, now time.Time) error {
	seasonID, err := w.rankSeason(ctx, q, g, now)
	if err != nil || seasonID == "" {
		return err
	}
	cat := g.Category.String
	ended := now
	if g.EndedAt.Valid {
		ended = g.EndedAt.Time
	}
	since := points.DayStartVN(ended)

	for _, s := range sides { // ascending user id
		row, err := q.LockSeasonRank(ctx, store.LockSeasonRankParams{SeasonID: seasonID, UserID: pg(s.id), Category: cat})
		switch {
		case err == nil:
			s.exists, s.pre, s.start = true, int(row.Points), int(row.StartPoints)
		case errors.Is(err, pgx.ErrNoRows):
			if s.start, err = startPoints(ctx, q, s.id, cat, seasonID); err != nil {
				return err
			}
			s.pre = s.start
		default:
			return fmt.Errorf("lock season rank: %w", err)
		}
	}
	for _, s := range sides {
		opp := sides[0]
		if opp == s {
			opp = sides[1]
		}
		n, err := q.CountRankChangesSince(ctx, store.CountRankChangesSinceParams{
			UserID: pg(s.id), OpponentID: pg(opp.id), Category: cat, Since: ts(since), GameID: g.ID,
		})
		if err != nil {
			return fmt.Errorf("count rank changes: %w", err)
		}
		s.counts = int(n) < snap.RankDailyGamesPerOpponent
	}
	for _, s := range sides {
		if !s.counts {
			continue
		}
		opp := sides[0]
		if opp == s {
			opp = sides[1]
		}
		after := ApplyRank(s.pre, RankDelta(s.res, s.pre, opp.pre, params))
		delta := after - s.pre
		inserted, err := q.InsertRankChange(ctx, store.InsertRankChangeParams{
			GameID: g.ID, UserID: pg(s.id), OpponentID: pg(opp.id), SeasonID: seasonID, Category: cat,
			PointsBefore: int32(s.pre), Delta: int32(delta), PointsAfter: int32(after), CreatedAt: ts(ended),
		})
		if err != nil {
			return fmt.Errorf("insert rank change: %w", err)
		}
		if inserted == 0 {
			continue // already counted for this game
		}
		if err := q.UpsertSeasonRank(ctx, store.UpsertSeasonRankParams{
			SeasonID: seasonID, UserID: pg(s.id), Category: cat, Points: int32(after), StartPoints: int32(s.start), Now: ts(now),
		}); err != nil {
			return fmt.Errorf("upsert season rank: %w", err)
		}
		t, div := TierOf(after)
		s.ev.Category = CategoryProto(cat)
		s.ev.RankDelta, s.ev.RankPoints = int32(delta), int32(after)
		s.ev.Tier, s.ev.Division = t.Proto(), uint32(div)
	}
	return nil
}

// publish pushes the events after commit; failures are logged only.
func (w *Worker) publish(ctx context.Context, sides []*side) {
	if w.d.Bus == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	for _, s := range sides {
		topic := realtime.UserTopic(s.id)
		ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_ProgressionUpdated{ProgressionUpdated: s.ev}}
		if err := w.d.Bus.Publish(ctx, topic, ev); err != nil {
			w.d.Log.Error("publish ProgressionUpdated", "err", err, "user", s.id)
		}
		for i, item := range s.granted {
			rg := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_RewardGranted{RewardGranted: &monarchv1.RewardGranted{ItemId: item, SourceRef: s.refs[i]}}}
			if err := w.d.Bus.Publish(ctx, topic, rg); err != nil {
				w.d.Log.Error("publish RewardGranted", "err", err, "user", s.id)
			}
		}
	}
}

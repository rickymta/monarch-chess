package progression

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/items"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// revoked is one item a user lost, with the grant source that was revoked.
type revoked struct{ item, ref string }

// annulSide is one player's state while an annulled game is reversed.
type annulSide struct {
	id      uuid.UUID
	oldXP   int64
	newXP   int64
	xpDelta int64
	ev      *monarchv1.ProgressionUpdated
	lost    []revoked
}

// processAnnul reverses the progression of one annulled game in its own
// transaction. It returns false when the row is locked elsewhere, already
// processed, or deferred behind a concurrent 'finish' processing.
//
// Lock order: annul outbox row, [finish outbox row], users ascending id,
// seasons row (FOR SHARE), season_ranks ascending user_id.
func (w *Worker) processAnnul(ctx context.Context, gameID pgtype.UUID, snap settings.Snapshot, now time.Time) (bool, error) {
	tx, err := w.d.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	if _, err := q.LockProgressionOutbox(ctx, store.LockProgressionOutboxParams{GameID: gameID, Kind: kindAnnul, Now: ts(now), MaxAttempts: MaxAttempts}); errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	} else if err != nil {
		return false, fmt.Errorf("lock outbox: %w", err)
	}

	// The game's 'finish' row must not be racing us: if it is still pending, the
	// game never counted, so retire it; if another worker holds it, retry later.
	processed, err := q.GetFinishOutboxState(ctx, gameID)
	var sides []*annulSide
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		// no finish row at all: nothing was ever applied through the outbox
	case err != nil:
		return false, fmt.Errorf("finish outbox state: %w", err)
	case !processed:
		if _, err := q.LockPendingFinishOutbox(ctx, gameID); errors.Is(err, pgx.ErrNoRows) {
			// Locked by a concurrent finish, or processed since we looked.
			_ = tx.Rollback(ctx)
			dctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			if derr := w.d.Queries.DeferProgressionOutbox(dctx, store.DeferProgressionOutboxParams{GameID: gameID, Kind: kindAnnul, NextAttemptAt: ts(now.Add(notReadyDelay))}); derr != nil {
				return false, derr
			}
			return false, nil
		} else if err != nil {
			return false, fmt.Errorf("lock finish outbox: %w", err)
		}
		if err := q.MarkProgressionProcessed(ctx, store.MarkProgressionProcessedParams{GameID: gameID, Kind: kindFinish, Now: ts(now)}); err != nil {
			return false, fmt.Errorf("retire finish: %w", err)
		}
	default:
		if sides, err = w.reverse(ctx, q, gameID, snap, now); err != nil {
			return false, err
		}
	}
	if err := q.MarkProgressionProcessed(ctx, store.MarkProgressionProcessedParams{GameID: gameID, Kind: kindAnnul, Now: ts(now)}); err != nil {
		return false, fmt.Errorf("mark processed: %w", err)
	}
	if err := commit(ctx, tx); err != nil {
		return false, fmt.Errorf("commit: %w", err)
	}
	w.publishAnnul(ctx, sides)
	return true, nil
}

// reverse undoes the XP and rank effects of a game and revokes rewards that
// no longer qualify.
func (w *Worker) reverse(ctx context.Context, q *store.Queries, gameID pgtype.UUID, snap settings.Snapshot, now time.Time) ([]*annulSide, error) {
	userIDs, err := q.ListAnnulUsers(ctx, gameID)
	if err != nil {
		return nil, fmt.Errorf("list users: %w", err)
	}
	if len(userIDs) == 0 {
		return nil, nil // already reversed
	}
	byUser := make(map[uuid.UUID]*annulSide, len(userIDs))
	var sides []*annulSide
	for _, id := range userIDs { // ascending id
		u, err := q.LockUserRow(ctx, id)
		if err != nil {
			return nil, fmt.Errorf("lock user: %w", err)
		}
		s := &annulSide{id: uuid.UUID(id.Bytes), oldXP: u.Xp, newXP: u.Xp}
		s.ev = &monarchv1.ProgressionUpdated{GameId: uuid.UUID(gameID.Bytes).String()}
		byUser[s.id] = s
		sides = append(sides, s)
	}

	awards, err := q.ListGameXPAwards(ctx, gameID)
	if err != nil {
		return nil, fmt.Errorf("list xp awards: %w", err)
	}
	for _, a := range awards {
		s := byUser[uuid.UUID(a.UserID.Bytes)]
		if a.Xp > 0 {
			if s.newXP, err = q.SubUserXP(ctx, store.SubUserXPParams{ID: a.UserID, Xp: int64(a.Xp)}); err != nil {
				return nil, fmt.Errorf("sub xp: %w", err)
			}
		}
		if err := q.AnnulXPAward(ctx, store.AnnulXPAwardParams{GameID: gameID, UserID: a.UserID, Now: ts(now)}); err != nil {
			return nil, fmt.Errorf("annul xp award: %w", err)
		}
	}

	changes, err := q.ListGameRankChanges(ctx, gameID)
	if err != nil {
		return nil, fmt.Errorf("list rank changes: %w", err)
	}
	seasonStatus := map[string]string{}
	for _, c := range changes { // seasons before season_ranks
		if _, ok := seasonStatus[c.SeasonID]; ok {
			continue
		}
		season, err := q.GetSeasonForShare(ctx, c.SeasonID)
		if err != nil {
			return nil, fmt.Errorf("get season: %w", err)
		}
		seasonStatus[c.SeasonID] = season.Status
	}
	type rankState struct {
		c           store.RankChange
		points, top int
		games       int
	}
	var ranks []rankState
	for _, c := range changes { // ascending user_id
		row, err := q.LockSeasonRank(ctx, store.LockSeasonRankParams{SeasonID: c.SeasonID, UserID: c.UserID, Category: c.Category})
		if err != nil {
			return nil, fmt.Errorf("lock season rank: %w", err)
		}
		if err := q.AnnulRankChange(ctx, store.AnnulRankChangeParams{GameID: gameID, UserID: c.UserID, Now: ts(now)}); err != nil {
			return nil, fmt.Errorf("annul rank change: %w", err)
		}
		points := max(0, int(row.Points)-int(c.Delta)) // no tier floor when reversing
		peak, err := q.MaxLiveRankPoints(ctx, store.MaxLiveRankPointsParams{
			Fallback: row.StartPoints, Points: int32(points), SeasonID: c.SeasonID, UserID: c.UserID, Category: c.Category,
		})
		if err != nil {
			return nil, fmt.Errorf("peak points: %w", err)
		}
		if err := q.ReverseSeasonRank(ctx, store.ReverseSeasonRankParams{
			Points: int32(points), PeakPoints: peak, Now: ts(now), SeasonID: c.SeasonID, UserID: c.UserID, Category: c.Category,
		}); err != nil {
			return nil, fmt.Errorf("reverse season rank: %w", err)
		}
		ranks = append(ranks, rankState{c: c, points: points, top: int(peak), games: max(0, int(row.Games)-1)})
		s := byUser[uuid.UUID(c.UserID.Bytes)]
		t, div := TierOf(points)
		s.ev.Category = CategoryProto(c.Category)
		s.ev.RankDelta, s.ev.RankPoints = -c.Delta, int32(points)
		s.ev.Tier, s.ev.Division = t.Proto(), uint32(div)
	}

	// Rewards. Users are already locked, so Revoke may touch their rows.
	for _, s := range sides {
		s.xpDelta = s.newXP - s.oldXP
		level, _, _ := LevelForXP(s.newXP)
		s.ev.XpGained, s.ev.Level = s.xpDelta, uint32(level)
		if s.xpDelta == 0 {
			continue
		}
		refs, err := q.ListActiveGrantRefs(ctx, store.ListActiveGrantRefsParams{UserID: pg(s.id), Prefix: "level:"})
		if err != nil {
			return nil, fmt.Errorf("list level grants: %w", err)
		}
		for _, ref := range refs {
			n, err := strconv.Atoi(strings.TrimPrefix(ref, "level:"))
			if err != nil || n <= level {
				continue
			}
			if err := s.revoke(ctx, q, ref, now); err != nil {
				return nil, err
			}
		}
	}
	for _, r := range ranks {
		if seasonStatus[r.c.SeasonID] != "closed" {
			continue
		}
		s := byUser[uuid.UUID(r.c.UserID.Bytes)]
		prefix := fmt.Sprintf("season:%s:%s:", r.c.SeasonID, r.c.Category)
		refs, err := q.ListActiveGrantRefs(ctx, store.ListActiveGrantRefsParams{UserID: r.c.UserID, Prefix: prefix})
		if err != nil {
			return nil, fmt.Errorf("list season grants: %w", err)
		}
		eligible := map[string]bool{}
		if r.games >= snap.SeasonMinGames {
			for _, t := range RewardTiers(r.top) {
				eligible[t.Key()] = true
			}
		}
		for _, ref := range refs {
			if eligible[strings.TrimPrefix(ref, prefix)] {
				continue
			}
			if err := s.revoke(ctx, q, ref, now); err != nil {
				return nil, err
			}
		}
	}
	return sides, nil
}

func (s *annulSide) revoke(ctx context.Context, q *store.Queries, ref string, now time.Time) error {
	lost, err := items.Revoke(ctx, q, s.id, ref, now)
	if err != nil {
		return err
	}
	for _, item := range lost {
		s.lost = append(s.lost, revoked{item: item, ref: ref})
		if !slices.Contains(s.ev.RevokedItemIds, item) {
			s.ev.RevokedItemIds = append(s.ev.RevokedItemIds, item)
		}
	}
	return nil
}

// publishAnnul pushes the events after commit; failures are logged only.
func (w *Worker) publishAnnul(ctx context.Context, sides []*annulSide) {
	if w.d.Bus == nil || len(sides) == 0 {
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
		for _, l := range s.lost {
			rr := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_RewardRevoked{RewardRevoked: &monarchv1.RewardRevoked{ItemId: l.item, SourceRef: l.ref}}}
			if err := w.d.Bus.Publish(ctx, topic, rr); err != nil {
				w.d.Log.Error("publish RewardRevoked", "err", err, "user", s.id)
			}
		}
	}
}

package game

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/store"
)

// loadOutcomes builds the persisted outcome (Elo, win points, and the
// viewer's own XP and rank change) of every finished, non-annulled game in
// games. It runs at most four queries however many games there are. Games
// without an outcome are absent from the map. Elo and points are public; XP
// and rank are filled only when viewer played the game.
func loadOutcomes(ctx context.Context, q *store.Queries, games []store.Game, viewer uuid.UUID) (map[uuid.UUID]*monarchv1.GameOutcome, error) {
	outs := map[uuid.UUID]*monarchv1.GameOutcome{}
	var ids, mine []pgtype.UUID
	var refs []string
	var winners []pgtype.UUID
	for _, g := range games {
		if g.Status != "finished" || g.Termination.String == "annulled" {
			continue
		}
		gid := uuid.UUID(g.ID.Bytes)
		outs[gid] = &monarchv1.GameOutcome{}
		ids = append(ids, g.ID)
		switch g.Result.String {
		case "1-0":
			winners, refs = append(winners, g.WhiteID), append(refs, gid.String())
		case "0-1":
			winners, refs = append(winners, g.BlackID), append(refs, gid.String())
		}
		if viewer != uuid.Nil && (uuid.UUID(g.WhiteID.Bytes) == viewer || uuid.UUID(g.BlackID.Bytes) == viewer) {
			mine = append(mine, g.ID)
		}
	}
	if len(ids) == 0 {
		return outs, nil
	}
	byID := make(map[uuid.UUID]store.Game, len(ids))
	for _, g := range games {
		byID[uuid.UUID(g.ID.Bytes)] = g
	}

	changes, err := q.ListRatingChangesByGames(ctx, ids)
	if err != nil {
		return nil, err
	}
	for _, c := range changes {
		gid := uuid.UUID(c.GameID.Bytes)
		o, g := outs[gid], byID[gid]
		if o == nil {
			continue
		}
		switch c.UserID {
		case g.WhiteID:
			o.WhiteRatingDelta = c.Delta
		case g.BlackID:
			o.BlackRatingDelta = c.Delta
		}
	}

	if len(refs) > 0 {
		wins, err := q.ListWinPointsByGames(ctx, store.ListWinPointsByGamesParams{UserIds: winners, Refs: refs})
		if err != nil {
			return nil, err
		}
		for _, w := range wins {
			if gid, err := uuid.Parse(w.Ref); err == nil && outs[gid] != nil {
				outs[gid].PointsAwarded += w.Delta
			}
		}
	}

	if len(mine) == 0 {
		return outs, nil
	}
	xps, err := q.ListXPAwardsForUser(ctx, store.ListXPAwardsForUserParams{UserID: pg(viewer), GameIds: mine})
	if err != nil {
		return nil, err
	}
	for _, x := range xps {
		if o := outs[uuid.UUID(x.GameID.Bytes)]; o != nil {
			o.XpGained, o.ProgressionReady = int64(x.Xp), true
		}
	}
	ranks, err := q.ListRankChangesForUser(ctx, store.ListRankChangesForUserParams{UserID: pg(viewer), GameIds: mine})
	if err != nil {
		return nil, err
	}
	for _, r := range ranks {
		if o := outs[uuid.UUID(r.GameID.Bytes)]; o != nil {
			tier, div := progression.TierOf(int(r.PointsAfter))
			o.RankDelta, o.RankPoints = r.Delta, r.PointsAfter
			o.Tier, o.Division = tier.Proto(), uint32(div)
		}
	}
	return outs, nil
}

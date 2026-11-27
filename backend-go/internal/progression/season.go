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
	"monarch/backend/internal/store"
)

// Categories lists the rated categories in API order.
var Categories = []string{"bullet", "blitz", "rapid"}

func ts(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t.UTC(), Valid: true} }

func pg(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

// CategoryProto maps a stored category to its API enum.
func CategoryProto(c string) monarchv1.RatingCategory {
	switch c {
	case "bullet":
		return monarchv1.RatingCategory_RATING_CATEGORY_BULLET
	case "blitz":
		return monarchv1.RatingCategory_RATING_CATEGORY_BLITZ
	case "rapid":
		return monarchv1.RatingCategory_RATING_CATEGORY_RAPID
	}
	return monarchv1.RatingCategory_RATING_CATEGORY_UNSPECIFIED
}

// CurrentSeason returns the active season, creating the season of now when
// none is active yet. It never fails just because the season of now is closed. q may be bound to a transaction.
func CurrentSeason(ctx context.Context, q *store.Queries, now time.Time) (store.Season, error) {
	s, err := q.GetActiveSeason(ctx)
	if err == nil {
		return s, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return store.Season{}, fmt.Errorf("get active season: %w", err)
	}
	id, start, end := SeasonFor(now)
	if err := q.InsertActiveSeason(ctx, store.InsertActiveSeasonParams{ID: id, StartsAt: ts(start), EndsAt: ts(end)}); err != nil {
		return store.Season{}, fmt.Errorf("create season: %w", err)
	}
	// Re-read: a concurrent creator may have won (the insert is a no-op on any
	// conflict, including seasons_one_active).
	s, err = q.GetActiveSeason(ctx)
	if err == nil {
		return s, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return store.Season{}, fmt.Errorf("get active season: %w", err)
	}
	// The season of now exists but is closed and nothing is active (the
	// rollover owns creating the next one). Serve the season of now anyway.
	if s, err = q.GetSeason(ctx, id); err == nil {
		return s, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return store.Season{}, fmt.Errorf("get season: %w", err)
	}
	// Nothing could be created or read: serve a read-only placeholder, never a
	// fabricated active season.
	slog.ErrorContext(ctx, "current season missing and could not be created", "season", id)
	return store.Season{ID: id, StartsAt: ts(start), EndsAt: ts(end), Status: "closed"}, nil
}

// prevSeasonID returns the id of the month before seasonID ("YYYY-MM").
func prevSeasonID(seasonID string) (string, bool) {
	t, err := time.Parse("2006-01", seasonID)
	if err != nil {
		return "", false
	}
	return t.AddDate(0, -1, 0).Format("2006-01"), true
}

// startPoints returns the opening points of a season for a user and category:
// the drop from the immediately preceding season, or 0 when it was not played.
func startPoints(ctx context.Context, q *store.Queries, userID uuid.UUID, category, seasonID string) (int, error) {
	prevID, ok := prevSeasonID(seasonID)
	if !ok {
		return 0, nil
	}
	prev, err := q.GetPriorSeasonPoints(ctx, store.GetPriorSeasonPointsParams{UserID: pg(userID), Category: category, PrevSeasonID: prevID})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("prior season points: %w", err)
	}
	return SeasonStartPoints(int(prev)), nil
}

func rankProto(category string, points, games int) *monarchv1.SeasonRank {
	t, div := TierOf(points)
	return &monarchv1.SeasonRank{
		Category: CategoryProto(category), Tier: t.Proto(), Division: uint32(div),
		Points: int32(points), Games: uint32(games),
	}
}

// Snapshot returns the user's level progress and the current season's rank for
// all three categories (not-yet-played ones show their expected start points).
func Snapshot(ctx context.Context, q *store.Queries, userID uuid.UUID, now time.Time) (*monarchv1.Progress, []*monarchv1.SeasonRank, string, error) {
	u, err := q.GetUserByID(ctx, pg(userID))
	if err != nil {
		return nil, nil, "", fmt.Errorf("get user: %w", err)
	}
	season, err := CurrentSeason(ctx, q, now)
	if err != nil {
		return nil, nil, "", err
	}
	rows, err := q.ListSeasonRanksForUser(ctx, store.ListSeasonRanksForUserParams{SeasonID: season.ID, UserID: pg(userID)})
	if err != nil {
		return nil, nil, "", fmt.Errorf("list season ranks: %w", err)
	}
	by := make(map[string]store.SeasonRank, len(rows))
	for _, r := range rows {
		by[r.Category] = r
	}
	ranks := make([]*monarchv1.SeasonRank, 0, len(Categories))
	for _, c := range Categories {
		if r, ok := by[c]; ok {
			ranks = append(ranks, rankProto(c, int(r.Points), int(r.Games)))
			continue
		}
		sp, err := startPoints(ctx, q, userID, c, season.ID)
		if err != nil {
			return nil, nil, "", err
		}
		ranks = append(ranks, rankProto(c, sp, 0))
	}
	return progressProto(u.Xp), ranks, season.ID, nil
}

func progressProto(xp int64) *monarchv1.Progress {
	level, into, next := LevelForXP(xp)
	return &monarchv1.Progress{Level: uint32(level), Xp: xp, XpIntoLevel: into, XpForNextLevel: next}
}

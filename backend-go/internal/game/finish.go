package game

import (
	"bytes"
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/points"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// minWinPoints is the ply below which a resignation or abandonment earns no
// win points.
const minWinPoints = 20

// outcome is how a game ends. Status is "finished" or "aborted"; Result is
// "1-0", "0-1", "1/2-1/2" or empty.
type outcome struct {
	Status      string
	Result      string
	Termination string
}

// ended is the committed end state of a game, input to announceEnd.
type ended struct {
	Game                   store.Game
	WhiteDelta, BlackDelta int32
	Winner                 uuid.UUID // uuid.Nil on a draw or an aborted game
	Awarded, Balance       int64
}

// lossOutcome ends the game against loser: the other side wins, or the game
// is drawn when the winner cannot deliver mate.
func lossOutcome(loser chessrules.Color, winnerCanMate bool, termination string) outcome {
	o := outcome{Status: "finished", Termination: termination}
	switch {
	case !winnerCanMate:
		o.Result = "1/2-1/2"
	case loser == chessrules.White:
		o.Result = "0-1"
	default:
		o.Result = "1-0"
	}
	return o
}

// resignOutcome is always a loss for the resigner: the insufficient-mating-
// material draw exception applies only to timeout and abandonment.
func resignOutcome(resigner chessrules.Color) outcome {
	o := outcome{Status: "finished", Termination: "resign", Result: "1-0"}
	if resigner == chessrules.White {
		o.Result = "0-1"
	}
	return o
}

func uuidOf(id pgtype.UUID) uuid.UUID {
	if !id.Valid {
		return uuid.Nil
	}
	return uuid.UUID(id.Bytes)
}

// finish ends g inside tx. The caller must hold the games row lock. Locks are
// taken in the global order: users ascending, then ratings ascending.
// snap is fetched by the caller before Begin so no settings read happens
// while row locks are held.
func (s *Service) finish(ctx context.Context, tx pgx.Tx, g store.Game, o outcome, snap settings.Snapshot, now time.Time) (ended, error) {
	q := store.New(tx)
	var err error
	fin, err := q.FinishGame(ctx, store.FinishGameParams{
		ID: g.ID, Status: o.Status, Result: text(o.Result), Termination: text(o.Termination),
		WhiteMs: g.WhiteMs, BlackMs: g.BlackMs, Now: ptz(now),
	})
	if err != nil {
		return ended{}, fmt.Errorf("finish game: %w", err)
	}
	e := ended{Game: fin}
	white, black := uuidOf(g.WhiteID), uuidOf(g.BlackID)

	var ids []uuid.UUID
	for _, id := range []uuid.UUID{white, black} {
		if id != uuid.Nil {
			ids = append(ids, id)
		}
	}
	slices.SortFunc(ids, func(a, b uuid.UUID) int { return bytes.Compare(a[:], b[:]) })
	for _, id := range ids {
		if _, err := q.LockUserRow(ctx, pg(id)); err != nil {
			return ended{}, fmt.Errorf("lock user: %w", err)
		}
		if err := q.SetUserCurrentGame(ctx, store.SetUserCurrentGameParams{ID: pg(id)}); err != nil {
			return ended{}, fmt.Errorf("clear current game: %w", err)
		}
	}

	if o.Status == "finished" && g.Rated && g.Category.Valid && white != uuid.Nil && black != uuid.Nil {
		if e.WhiteDelta, e.BlackDelta, err = s.applyElo(ctx, q, g, o.Result, ids, snap.EloDailyGamesPerOpponent, now); err != nil {
			return ended{}, err
		}
	}

	switch o.Result {
	case "1-0":
		e.Winner = white
	case "0-1":
		e.Winner = black
	}
	earlyQuit := (o.Termination == "resign" || o.Termination == "abandon") && g.Ply < minWinPoints
	if e.Winner != uuid.Nil && !earlyQuit {
		if e.Awarded, e.Balance, err = points.AwardWin(ctx, q, e.Winner, uuid.UUID(g.ID.Bytes), snap, now); err != nil {
			return ended{}, err
		}
	}

	if o.Status == "finished" {
		if err := q.InsertProgressionOutbox(ctx, store.InsertProgressionOutboxParams{
			GameID: g.ID, Kind: "finish", Now: ptz(now),
		}); err != nil {
			return ended{}, fmt.Errorf("outbox: %w", err)
		}
	}
	return e, nil
}

// applyElo updates both players' ratings for a rated finished game. ids is
// the ascending list of the two user ids. dailyCap is the per-pair daily limit
// of Elo-rated games per category.
func (s *Service) applyElo(ctx context.Context, q *store.Queries, g store.Game, result string, ids []uuid.UUID, dailyCap int, now time.Time) (whiteDelta, blackDelta int32, err error) {
	cat := g.Category.String
	// Anti-farm: a pair that already played dailyCap rated games in this
	// category today (Vietnam day) earns no further Elo. Counted before any
	// ratings row is locked.
	n, err := q.CountPairRatedGamesSince(ctx, store.CountPairRatedGamesSinceParams{
		UserID: g.WhiteID, OpponentID: g.BlackID, Category: cat, Since: ptz(points.DayStartVN(now)),
	})
	if err != nil {
		return 0, 0, fmt.Errorf("count pair games: %w", err)
	}
	if n >= int64(dailyCap) {
		return 0, 0, nil
	}
	for _, id := range ids {
		if err := q.EnsureRating(ctx, store.EnsureRatingParams{UserID: pg(id), Category: cat, Now: ptz(now)}); err != nil {
			return 0, 0, fmt.Errorf("ensure rating: %w", err)
		}
	}
	rows := map[uuid.UUID]store.Rating{}
	for _, id := range ids {
		r, err := q.LockRating(ctx, store.LockRatingParams{UserID: pg(id), Category: cat})
		if err != nil {
			return 0, 0, fmt.Errorf("lock rating: %w", err)
		}
		rows[id] = r
	}
	white, black := rows[uuidOf(g.WhiteID)], rows[uuidOf(g.BlackID)]
	ws := 0.5
	switch result {
	case "1-0":
		ws = 1
	case "0-1":
		ws = 0
	}
	wd := rating.Delta(int(white.Rating), int(white.Games), int(black.Rating), ws)
	bd := rating.Delta(int(black.Rating), int(black.Games), int(white.Rating), 1-ws)
	for _, c := range []struct {
		r store.Rating
		d int
	}{{white, wd}, {black, bd}} {
		after := int32(int(c.r.Rating) + c.d)
		if err := q.UpdateRating(ctx, store.UpdateRatingParams{UserID: c.r.UserID, Category: cat, Rating: after, Now: ptz(now)}); err != nil {
			return 0, 0, fmt.Errorf("update rating: %w", err)
		}
		if err := q.InsertRatingChange(ctx, store.InsertRatingChangeParams{
			GameID: g.ID, UserID: c.r.UserID, Category: cat,
			RatingBefore: c.r.Rating, RatingAfter: after, Delta: int32(c.d), Now: ptz(now),
		}); err != nil {
			return 0, 0, fmt.Errorf("insert rating change: %w", err)
		}
	}
	return int32(wd), int32(bd), nil
}

// announceEnd publishes the end-of-game events after commit. It never fails
// the request and survives a cancelled request context.
func (s *Service) announceEnd(ctx context.Context, e ended) {
	ctx = context.WithoutCancel(ctx)
	g := e.Game
	gid := uuidOf(g.ID)
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_GameEnded{GameEnded: &monarchv1.GameEnded{
		GameId: gid.String(), Result: resultProto(g.Result.String), Termination: terminations[g.Termination.String],
		WhiteRatingDelta: e.WhiteDelta, BlackRatingDelta: e.BlackDelta, PointsAwarded: e.Awarded, Version: uint64(g.Version),
	}}}
	if err := s.d.Bus.Publish(ctx, realtime.GameTopic(gid), ev); err != nil {
		s.d.Log.Error("publish GameEnded", "err", err, "game", gid)
	}
	if e.Awarded > 0 {
		pc := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_PointsChanged{PointsChanged: &monarchv1.PointsChanged{
			Delta: e.Awarded, Balance: e.Balance, Reason: points.ReasonGameWin,
		}}}
		if err := s.d.Bus.Publish(ctx, realtime.UserTopic(e.Winner), pc); err != nil {
			s.d.Log.Error("publish PointsChanged", "err", err, "user", e.Winner)
		}
	}
	if s.d.Redis != nil {
		if err := s.d.Redis.Del(ctx, presenceKeys(gid)...).Err(); err != nil {
			s.d.Log.Error("clear presence keys", "err", err, "game", gid)
		}
	}
	// Free the spectators' watch slots. Published after GameEnded: hubs see
	// both in publish order, so watchers still receive the result first.
	if err := s.d.Bus.UnwatchTopic(ctx, realtime.GameTopic(gid)); err != nil {
		s.d.Log.Error("unwatch game topic", "err", err, "game", gid)
	}
	// Spectators stop receiving the game chat too; the players keep it for the
	// post-game window.
	if err := s.d.Bus.UnwatchTopicExcept(ctx, realtime.ChatTopic("game:"+gid.String()), uuidOf(g.WhiteID), uuidOf(g.BlackID)); err != nil {
		s.d.Log.Error("unwatch game chat topic", "err", err, "game", gid)
	}
	for _, id := range []uuid.UUID{uuidOf(g.WhiteID), uuidOf(g.BlackID)} {
		if id == uuid.Nil {
			continue
		}
		if err := s.d.Bus.LeaveTopic(ctx, id, realtime.GameTopic(gid)); err != nil {
			s.d.Log.Error("leave game topic", "err", err, "user", id)
		}
	}
}

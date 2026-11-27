package game

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// MatchRequest asks for a game between two queued players.
type MatchRequest struct {
	A, B  uuid.UUID
	TC    settings.TimeControl
	Rated bool
}

// ErrUnavailable lists the players who can no longer be matched: they already
// have a game or are banned. Users is in
// ascending id order.
type ErrUnavailable struct{ Users []uuid.UUID }

func (e ErrUnavailable) Error() string {
	return fmt.Sprintf("game: players unavailable: %v", e.Users)
}

// ChooseWhite reports whether A plays white: the player with the smaller
// recent colour balance (white games minus black games) takes white, and equal
// balances are decided by coin.
func ChooseWhite(balanceA, balanceB int, coin func() bool) bool {
	switch {
	case balanceA < balanceB:
		return true
	case balanceA > balanceB:
		return false
	}
	return coin()
}

func coinFlip() bool {
	n, err := randIndex(2)
	return err != nil || n == 0
}

// unavailable reports whether u cannot start a game: soft-deleted or banned.
func unavailable(u store.User, now time.Time) bool {
	if u.DeletedAt.Valid {
		return true
	}
	if !u.BannedUntil.Valid {
		return false
	}
	return u.BannedUntil.InfinityModifier == pgtype.Infinity || u.BannedUntil.Time.After(now)
}

// StartMatch creates and starts the game for two matched players. snap must be
// read by the caller before the call (no settings are read under row locks).
// It returns ErrUnavailable when a player cannot play any more.
func (s *Service) StartMatch(ctx context.Context, r MatchRequest, snap settings.Snapshot) (*monarchv1.Game, error) {
	if r.A == r.B {
		return nil, s.internal(errors.New("match with self"))
	}
	var category pgtype.Text
	if c, ok := rating.CategoryOf(r.TC.InitialSeconds, r.TC.IncrementSeconds); ok {
		category = text(string(c))
	} else if r.Rated {
		return nil, s.internal(errors.New("rated match without a rating category"))
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, s.internal(err)
	}
	now := s.d.Now()

	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	// Lock order: users by ascending id (there is no games row yet).
	ids := [2]uuid.UUID{r.A, r.B}
	if bytes.Compare(ids[0][:], ids[1][:]) > 0 {
		ids[0], ids[1] = ids[1], ids[0]
	}
	users := map[uuid.UUID]store.User{}
	var blocked []uuid.UUID
	for _, uid := range ids {
		u, err := q.LockUserRow(ctx, pg(uid))
		if errors.Is(err, pgx.ErrNoRows) {
			blocked = append(blocked, uid)
			continue
		}
		if err != nil {
			return nil, s.internal(err)
		}
		users[uid] = u
		if u.CurrentGameID.Valid || unavailable(u, now) {
			blocked = append(blocked, uid)
		}
	}
	if len(blocked) > 0 {
		return nil, ErrUnavailable{Users: blocked}
	}

	balA, err := q.RecentColorBalance(ctx, pg(r.A))
	if err != nil {
		return nil, s.internal(err)
	}
	balB, err := q.RecentColorBalance(ctx, pg(r.B))
	if err != nil {
		return nil, s.internal(err)
	}
	whiteID, blackID := r.B, r.A
	if ChooseWhite(int(balA), int(balB), coinFlip) {
		whiteID, blackID = r.A, r.B
	}
	white, black := users[whiteID], users[blackID]
	wl, err := effectiveLoadout(ctx, q, white)
	if err != nil {
		return nil, s.internal(err)
	}
	bl, err := effectiveLoadout(ctx, q, black)
	if err != nil {
		return nil, s.internal(err)
	}
	g, err := q.InsertMatchedGame(ctx, store.InsertMatchedGameParams{
		ID: pg(id), WhiteID: pg(whiteID), BlackID: pg(blackID),
		InitialSeconds: int32(r.TC.InitialSeconds), IncrementSeconds: int32(r.TC.IncrementSeconds),
		Category: category, Rated: r.Rated, Fen: chessrules.New().FEN(),
		WhiteMs: int64(r.TC.InitialSeconds) * 1000, BlackMs: int64(r.TC.InitialSeconds) * 1000,
		Now: ptz(now), DeadlineAt: ptz(now.Add(snap.FirstMoveTimeout)),
		WhitePieces3d: text(wl.pieces3d), WhitePieces2d: text(wl.pieces2d),
		BlackPieces3d: text(bl.pieces3d), BlackPieces2d: text(bl.pieces2d),
		Board: text(wl.board), // the board follows the white player
	})
	if err != nil {
		return nil, s.internal(err)
	}
	for _, uid := range ids {
		if err := q.SetUserCurrentGame(ctx, store.SetUserCurrentGameParams{GameID: g.ID, ID: pg(uid)}); err != nil {
			return nil, s.internal(err)
		}
	}
	if err := commit(ctx, tx); err != nil {
		return nil, s.internal(err)
	}

	// As in JoinRoom: JoinTopic precedes the game-topic publish because it is
	// applied asynchronously on remote instances.
	bg := context.WithoutCancel(ctx)
	for _, uid := range ids {
		s.leaveQueue(ctx, uid)
		if err := s.d.Bus.JoinTopic(bg, uid, realtime.GameTopic(id)); err != nil {
			s.d.Log.Error("join game topic", "err", err, "game", id)
		}
	}
	pb := toProto(g, &white, &black, nil, uuid.Nil)
	started := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_GameStarted{GameStarted: &monarchv1.GameStarted{Game: pb}}}
	for _, topic := range []string{realtime.UserTopic(whiteID), realtime.UserTopic(blackID), realtime.GameTopic(id)} {
		if err := s.d.Bus.Publish(bg, topic, started); err != nil {
			s.d.Log.Error("publish GameStarted", "err", err, "topic", topic)
		}
	}
	for uid, c := range map[uuid.UUID]monarchv1.Color{whiteID: monarchv1.Color_COLOR_WHITE, blackID: monarchv1.Color_COLOR_BLACK} {
		found := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_MatchFound{
			MatchFound: &monarchv1.MatchFound{GameId: id.String(), Color: c},
		}}
		if err := s.d.Bus.Publish(bg, realtime.UserTopic(uid), found); err != nil {
			s.d.Log.Error("publish MatchFound", "err", err, "user", uid)
		}
	}
	return pb, nil
}

package game

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/items"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

const maxCodeAttempts = 3

func ptz(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t.UTC(), Valid: true} }

func text(s string) pgtype.Text { return pgtype.Text{String: s, Valid: s != ""} }

// loadout is the effective cosmetic set of a user: the equipped item of each
// kind, or the catalog default when the slot is empty.
type loadout struct{ pieces3d, pieces2d, board string }

func effectiveLoadout(ctx context.Context, q *store.Queries, u store.User) (loadout, error) {
	defaults, err := q.ListDefaultItems(ctx)
	if err != nil {
		return loadout{}, err
	}
	var l loadout
	for _, d := range defaults {
		switch d.Kind {
		case items.KindPieces3D:
			l.pieces3d = d.ID
		case items.KindPieces2D:
			l.pieces2d = d.ID
		case items.KindBoard:
			l.board = d.ID
		}
	}
	if u.LoadoutPieces3d.Valid {
		l.pieces3d = u.LoadoutPieces3d.String
	}
	if u.LoadoutPieces2d.Valid {
		l.pieces2d = u.LoadoutPieces2d.String
	}
	if u.LoadoutBoard.Valid {
		l.board = u.LoadoutBoard.String
	}
	return l, nil
}

// CreateRoom opens a waiting private room for the caller.
func (s *Service) CreateRoom(ctx context.Context, req *connect.Request[monarchv1.CreateRoomRequest]) (*connect.Response[monarchv1.CreateRoomResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	initial, inc := req.Msg.GetTimeControl().GetInitialSeconds(), req.Msg.GetTimeControl().GetIncrementSeconds()
	unlimited := initial == 0 && inc == 0
	if unlimited && req.Msg.Rated {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgUnlimitedCasual)
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	if snap.Maintenance {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgMaintenance)
	}
	if !unlimited && !snap.Allows(settings.TimeControl{InitialSeconds: initial, IncrementSeconds: inc}) {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgBadTimeControl)
	}
	var category pgtype.Text
	if c, ok := rating.CategoryOf(initial, inc); ok {
		category = text(string(c))
	}

	white := false
	switch req.Msg.PreferredColor {
	case monarchv1.Color_COLOR_WHITE:
		white = true
	case monarchv1.Color_COLOR_BLACK:
	default:
		n, err := randIndex(2)
		if err != nil {
			return nil, s.internal(err)
		}
		white = n == 0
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

	u, err := q.LockUserRow(ctx, pg(me))
	if err != nil {
		return nil, s.internal(err)
	}
	if u.DeletedAt.Valid { // deleted after authentication
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	if u.CurrentGameID.Valid {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)
	}
	l, err := effectiveLoadout(ctx, q, u)
	if err != nil {
		return nil, s.internal(err)
	}
	p := store.InsertRoomParams{
		ID: pg(id), CreatorID: pg(me), InitialSeconds: int32(initial), IncrementSeconds: int32(inc),
		Category: category, Rated: req.Msg.Rated, Fen: chessrules.New().FEN(),
		WhiteMs: int64(initial) * 1000, BlackMs: int64(initial) * 1000,
		DeadlineAt: ptz(now.Add(snap.RoomExpiry)), Board: text(l.board), Now: ptz(now),
	}
	if white {
		p.WhiteID, p.WhitePieces3d, p.WhitePieces2d = pg(me), text(l.pieces3d), text(l.pieces2d)
	} else {
		p.BlackID, p.BlackPieces3d, p.BlackPieces2d = pg(me), text(l.pieces3d), text(l.pieces2d)
	}
	var g store.Game
	inserted := false
	for range maxCodeAttempts {
		code, err := newRoomCode()
		if err != nil {
			return nil, s.internal(err)
		}
		p.Code = text(code)
		g, err = q.InsertRoom(ctx, p)
		if errors.Is(err, pgx.ErrNoRows) { // code collision
			continue
		}
		if err != nil {
			return nil, s.internal(err)
		}
		inserted = true
		break
	}
	if !inserted {
		return nil, s.internal(errors.New("room code space exhausted"))
	}
	if err := q.SetUserCurrentGame(ctx, store.SetUserCurrentGameParams{GameID: g.ID, ID: pg(me)}); err != nil {
		return nil, s.internal(err)
	}
	if err := commit(ctx, tx); err != nil {
		return nil, s.internal(err)
	}
	s.leaveQueue(ctx, me)
	if err := s.d.Bus.JoinTopic(context.WithoutCancel(ctx), me, realtime.GameTopic(id)); err != nil {
		s.d.Log.Error("join game topic", "err", err, "game", id)
	}
	var w, b *store.User
	if white {
		w = &u
	} else {
		b = &u
	}
	return connect.NewResponse(&monarchv1.CreateRoomResponse{Game: toProto(g, w, b, nil, me)}), nil
}

// JoinRoom seats the caller in the waiting room with the given code and
// starts the game.
func (s *Service) JoinRoom(ctx context.Context, req *connect.Request[monarchv1.JoinRoomRequest]) (*connect.Response[monarchv1.JoinRoomResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	code := NormalizeCode(req.Msg.Code)
	if code == "" {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgRoomNotFound)
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	if snap.Maintenance {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgMaintenance)
	}
	now := s.d.Now()

	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	// Lock order: games row, then users row.
	g, err := q.LockGameByCode(ctx, text(code))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && (g.Status != "waiting" || !g.DeadlineAt.Time.After(now))) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgRoomNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if uuid.UUID(g.CreatorID.Bytes) == me {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgOwnRoom)
	}
	u, err := q.LockUserRow(ctx, pg(me))
	if err != nil {
		return nil, s.internal(err)
	}
	if u.DeletedAt.Valid {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	if u.CurrentGameID.Valid {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)
	}
	l, err := effectiveLoadout(ctx, q, u)
	if err != nil {
		return nil, s.internal(err)
	}
	creator, err := q.GetUserByID(ctx, g.CreatorID)
	if err != nil {
		return nil, s.internal(err)
	}
	if creator.DeletedAt.Valid { // the room of a deleted account is gone
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgRoomNotFound)
	}
	p := store.StartRoomGameParams{
		ID: g.ID, WhiteID: g.WhiteID, BlackID: g.BlackID,
		WhitePieces3d: g.WhitePieces3d, WhitePieces2d: g.WhitePieces2d,
		BlackPieces3d: g.BlackPieces3d, BlackPieces2d: g.BlackPieces2d,
		Now: ptz(now), DeadlineAt: ptz(now.Add(snap.FirstMoveTimeout)),
	}
	var white, black *store.User
	if g.WhiteID.Valid {
		p.BlackID, p.BlackPieces3d, p.BlackPieces2d = pg(me), text(l.pieces3d), text(l.pieces2d)
		white, black = &creator, &u
	} else {
		p.WhiteID, p.WhitePieces3d, p.WhitePieces2d = pg(me), text(l.pieces3d), text(l.pieces2d)
		white, black = &u, &creator
	}
	g, err = q.StartRoomGame(ctx, p)
	if err != nil {
		return nil, s.internal(err)
	}
	if err := q.SetUserCurrentGame(ctx, store.SetUserCurrentGameParams{GameID: g.ID, ID: pg(me)}); err != nil {
		return nil, s.internal(err)
	}
	if err := commit(ctx, tx); err != nil {
		return nil, s.internal(err)
	}

	// JoinTopic must precede the game-topic publish: it is applied
	// asynchronously on remote instances. GameStarted also goes to both user
	// topics so a client never misses the start; gaps are recovered by GetGame.
	gid := uuid.UUID(g.ID.Bytes)
	s.leaveQueue(ctx, me)
	if err := s.d.Bus.JoinTopic(context.WithoutCancel(ctx), me, realtime.GameTopic(gid)); err != nil {
		s.d.Log.Error("join game topic", "err", err, "game", gid)
	}
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_GameStarted{
		GameStarted: &monarchv1.GameStarted{Game: toProto(g, white, black, nil, uuid.Nil)},
	}}
	for _, topic := range []string{
		realtime.UserTopic(uuid.UUID(g.WhiteID.Bytes)), realtime.UserTopic(uuid.UUID(g.BlackID.Bytes)), realtime.GameTopic(gid),
	} {
		if err := s.d.Bus.Publish(context.WithoutCancel(ctx), topic, ev); err != nil {
			s.d.Log.Error("publish GameStarted", "err", err, "topic", topic)
		}
	}
	return connect.NewResponse(&monarchv1.JoinRoomResponse{Game: toProto(g, white, black, nil, me)}), nil
}

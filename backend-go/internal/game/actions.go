package game

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// actionTx is a game transaction opened by an action RPC: the games row is
// locked and the caller's seat resolved.
type actionTx struct {
	tx     pgx.Tx
	q      *store.Queries
	g      store.Game
	me     uuid.UUID
	side   chessrules.Color
	seated bool // always true: begin refuses non-players
}

// begin parses the game id, opens a transaction and locks the game row. The
// caller must defer tx.Rollback. Callers fetch settings before begin.
func (s *Service) begin(ctx context.Context, gameID string, me uuid.UUID) (*actionTx, error) {
	id, err := uuid.Parse(gameID)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	side, err := s.seatOf(ctx, id, me)
	if err != nil {
		return nil, err
	}
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	q := store.New(tx)
	g, err := q.LockGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		_ = tx.Rollback(ctx)
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, s.internal(err)
	}
	return &actionTx{tx: tx, q: q, g: g, me: me, side: side, seated: true}, nil
}

// seatOf resolves the caller's colour from an unlocked read, so a non-player
// is refused before any row lock is taken (and can never trigger an expiry
// ending). A seat never changes once a game has started; a waiting room is
// joined through JoinRoom, not through this path.
func (s *Service) seatOf(ctx context.Context, id, me uuid.UUID) (chessrules.Color, error) {
	g, err := s.d.Queries.GetGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return 0, s.internal(err)
	}
	switch me {
	case uuidOf(g.WhiteID):
		return chessrules.White, nil
	case uuidOf(g.BlackID):
		return chessrules.Black, nil
	}
	return 0, apperr.New(connect.CodePermissionDenied, apperr.MsgNotAPlayer)
}

// checkExpired ends the game when its deadline has passed; see rejectIfExpired.
func (s *Service) checkExpired(ctx context.Context, a *actionTx, snap settings.Snapshot) error {
	return s.rejectIfExpired(ctx, a.tx, a.g, a.me, snap, s.d.Now())
}

// replay rebuilds the board and returns the stored moves.
func (s *Service) replay(ctx context.Context, a *actionTx) (*chessrules.Board, []store.GameMove, error) {
	return s.replayMoves(ctx, a.q, a.g.ID)
}

// requirePlayer checks the game is active and the caller is seated in it.
func requirePlayer(a *actionTx) error {
	if a.g.Status != "active" {
		return apperr.New(connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	}
	if !a.seated {
		return apperr.New(connect.CodePermissionDenied, apperr.MsgNotAPlayer)
	}
	return nil
}

// endGame finishes the game for a player action; see endGameTx.
func (s *Service) endGame(ctx context.Context, a *actionTx, o outcome, snap settings.Snapshot, moves []store.GameMove) (*monarchv1.Game, error) {
	return s.endGameTx(ctx, a.tx, a.q, a.g, o, snap, moves, a.me)
}

// endGameTx finishes the game, commits and announces; it returns the proto of
// the ended game as seen by viewer (uuid.Nil for staff).
func (s *Service) endGameTx(ctx context.Context, tx pgx.Tx, q *store.Queries, g store.Game, o outcome, snap settings.Snapshot, moves []store.GameMove, viewer uuid.UUID) (*monarchv1.Game, error) {
	now := s.d.Now()
	e, err := s.finish(ctx, tx, g, o, snap, now)
	if err != nil {
		return nil, s.internal(err)
	}
	white, black, err := s.loadPlayers(ctx, q, e.Game, map[uuid.UUID]*store.User{})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := commit(ctx, tx); err != nil {
		return nil, s.internal(err)
	}
	s.announceEnd(ctx, e)
	return toProto(e.Game, white, black, moves, viewer), nil
}

// Resign ends the game in the opponent's favour.
func (s *Service) Resign(ctx context.Context, req *connect.Request[monarchv1.ResignRequest]) (*connect.Response[monarchv1.ResignResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	a, err := s.begin(ctx, req.Msg.GameId, me)
	if err != nil {
		return nil, err
	}
	defer func() { _ = a.tx.Rollback(ctx) }()
	if err := s.checkExpired(ctx, a, snap); err != nil {
		return nil, err
	}
	if err := requirePlayer(a); err != nil {
		return nil, err
	}
	if a.g.Ply < 2 {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgUseAbort)
	}
	_, moves, err := s.replay(ctx, a)
	if err != nil {
		return nil, s.internal(err)
	}
	o := resignOutcome(a.side)
	g, err := s.endGame(ctx, a, o, snap, moves)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.ResignResponse{Game: g}), nil
}

// OfferDraw proposes a draw; an opponent's pending offer counts as agreement.
func (s *Service) OfferDraw(ctx context.Context, req *connect.Request[monarchv1.OfferDrawRequest]) (*connect.Response[monarchv1.OfferDrawResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	a, err := s.begin(ctx, req.Msg.GameId, me)
	if err != nil {
		return nil, err
	}
	defer func() { _ = a.tx.Rollback(ctx) }()
	if err := s.checkExpired(ctx, a, snap); err != nil {
		return nil, err
	}
	if err := requirePlayer(a); err != nil {
		return nil, err
	}
	if a.g.Ply < 2 {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgUseAbort)
	}
	switch a.g.DrawOffer.String {
	case colorName(a.side):
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgDrawAlreadyOffered)
	case colorName(a.side.Opponent()):
		if _, err := s.agreeDraw(ctx, a, snap); err != nil {
			return nil, err
		}
		return connect.NewResponse(&monarchv1.OfferDrawResponse{}), nil
	}
	g, err := a.q.SetGameDrawOffer(ctx, store.SetGameDrawOfferParams{ID: a.g.ID, DrawOffer: text(colorName(a.side)), Now: ptz(s.d.Now())})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := commit(ctx, a.tx); err != nil {
		return nil, s.internal(err)
	}
	gid := uuidOf(g.ID)
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_DrawOffered{DrawOffered: &monarchv1.DrawOffered{
		GameId: gid.String(), By: colorProto(colorName(a.side)),
	}}}
	if err := s.d.Bus.Publish(context.WithoutCancel(ctx), realtime.GameTopic(gid), ev); err != nil {
		s.d.Log.Error("publish DrawOffered", "err", err, "game", gid)
	}
	return connect.NewResponse(&monarchv1.OfferDrawResponse{}), nil
}

// agreeDraw ends the game as a drawn agreement.
func (s *Service) agreeDraw(ctx context.Context, a *actionTx, snap settings.Snapshot) (*monarchv1.Game, error) {
	_, moves, err := s.replay(ctx, a)
	if err != nil {
		return nil, s.internal(err)
	}
	return s.endGame(ctx, a, outcome{Status: "finished", Result: "1/2-1/2", Termination: "agreement"}, snap, moves)
}

// RespondDraw accepts or declines the opponent's draw offer.
func (s *Service) RespondDraw(ctx context.Context, req *connect.Request[monarchv1.RespondDrawRequest]) (*connect.Response[monarchv1.RespondDrawResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	a, err := s.begin(ctx, req.Msg.GameId, me)
	if err != nil {
		return nil, err
	}
	defer func() { _ = a.tx.Rollback(ctx) }()
	if err := s.checkExpired(ctx, a, snap); err != nil {
		return nil, err
	}
	if err := requirePlayer(a); err != nil {
		return nil, err
	}
	if a.g.DrawOffer.String != colorName(a.side.Opponent()) {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgNoDrawOffer)
	}
	if req.Msg.Accept {
		g, err := s.agreeDraw(ctx, a, snap)
		if err != nil {
			return nil, err
		}
		return connect.NewResponse(&monarchv1.RespondDrawResponse{Game: g}), nil
	}
	_, moves, err := s.replay(ctx, a)
	if err != nil {
		return nil, s.internal(err)
	}
	g, err := a.q.SetGameDrawOffer(ctx, store.SetGameDrawOfferParams{ID: a.g.ID, Now: ptz(s.d.Now())})
	if err != nil {
		return nil, s.internal(err)
	}
	white, black, err := s.loadPlayers(ctx, a.q, g, map[uuid.UUID]*store.User{})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := commit(ctx, a.tx); err != nil {
		return nil, s.internal(err)
	}
	gid := uuidOf(g.ID)
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_DrawDeclined{DrawDeclined: &monarchv1.DrawDeclined{
		GameId: gid.String(), By: colorProto(colorName(a.side)),
	}}}
	if err := s.d.Bus.Publish(context.WithoutCancel(ctx), realtime.GameTopic(gid), ev); err != nil {
		s.d.Log.Error("publish DrawDeclined", "err", err, "game", gid)
	}
	return connect.NewResponse(&monarchv1.RespondDrawResponse{Game: toProto(g, white, black, moves, me)}), nil
}

// Abort cancels a waiting room (creator only) or a game in which the caller
// has not yet moved. No rating or points change.
func (s *Service) Abort(ctx context.Context, req *connect.Request[monarchv1.AbortRequest]) (*connect.Response[monarchv1.AbortResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	a, err := s.begin(ctx, req.Msg.GameId, me)
	if err != nil {
		return nil, err
	}
	defer func() { _ = a.tx.Rollback(ctx) }()
	if err := s.checkExpired(ctx, a, snap); err != nil {
		return nil, err
	}
	switch a.g.Status {
	case "waiting":
		if uuidOf(a.g.CreatorID) != me {
			return nil, apperr.New(connect.CodePermissionDenied, apperr.MsgNotAPlayer)
		}
	case "active":
		if !a.seated {
			return nil, apperr.New(connect.CodePermissionDenied, apperr.MsgNotAPlayer)
		}
		hasMoved := (a.side == chessrules.White && a.g.Ply > 0) || (a.side == chessrules.Black && a.g.Ply > 1)
		if hasMoved {
			return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgCannotAbort)
		}
	default:
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	}
	_, moves, err := s.replay(ctx, a)
	if err != nil {
		return nil, s.internal(err)
	}
	g, err := s.endGame(ctx, a, outcome{Status: "aborted", Termination: "aborted"}, snap, moves)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.AbortResponse{Game: g}), nil
}

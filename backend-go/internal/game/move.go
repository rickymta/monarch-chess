package game

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/clock"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

// MakeMove applies one move for the caller, charging the server clock.
func (s *Service) MakeMove(ctx context.Context, req *connect.Request[monarchv1.MakeMoveRequest]) (*connect.Response[monarchv1.MakeMoveResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	id, err := uuid.Parse(req.Msg.GameId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	snap, err := s.d.Settings.Get(ctx)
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

	g, err := q.LockGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if g.Status != "active" {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	}
	var mover chessrules.Color
	switch me {
	case uuidOf(g.WhiteID):
		mover = chessrules.White
	case uuidOf(g.BlackID):
		mover = chessrules.Black
	default:
		return nil, apperr.New(connect.CodePermissionDenied, apperr.MsgNotAPlayer)
	}
	moves, err := q.ListGameMoves(ctx, g.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	ucis := make([]string, len(moves))
	for i, m := range moves {
		ucis[i] = m.Uci
	}
	board, err := chessrules.Replay(ucis)
	if err != nil {
		return nil, s.internal(err)
	}
	if board.Turn() != mover {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgNotYourTurn)
	}
	if int(req.Msg.ExpectedPly) != int(g.Ply) {
		return nil, apperr.New(connect.CodeAborted, apperr.MsgStalePosition)
	}

	res := clock.OnMove(
		clock.Control{
			Initial:   time.Duration(g.InitialSeconds) * time.Second,
			Increment: time.Duration(g.IncrementSeconds) * time.Second,
		},
		clock.State{WhiteMs: g.WhiteMs, BlackMs: g.BlackMs, Ply: int(g.Ply), TurnStartedAt: g.TurnStartedAt.Time},
		now, snap.FirstMoveTimeout,
	)
	if res.Flagged {
		// The timeout ending is committed; only then is the request refused.
		if mover == chessrules.White {
			g.WhiteMs = 0
		} else {
			g.BlackMs = 0
		}
		e, err := s.finish(ctx, tx, g, lossOutcome(mover, board.CanMate(mover.Opponent()), "timeout"), snap, now)
		if err != nil {
			return nil, s.internal(err)
		}
		if err := commit(ctx, tx); err != nil {
			return nil, s.internal(err)
		}
		s.announceEnd(ctx, e)
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgFlagged)
	}

	applied, err := board.Apply(req.Msg.Uci)
	if errors.Is(err, chessrules.ErrIllegalMove) {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgIllegalMove)
	}
	if err != nil {
		return nil, s.internal(err)
	}

	if err := q.InsertGameMove(ctx, store.InsertGameMoveParams{
		GameID: g.ID, Ply: g.Ply, Uci: req.Msg.Uci, San: applied.SAN, ClockMs: res.MoverMs, Now: ptz(now),
	}); err != nil {
		return nil, s.internal(err)
	}
	var deadline pgtype.Timestamptz
	if res.Deadline != nil {
		deadline = ptz(*res.Deadline)
	}
	offer := g.DrawOffer
	if offer.Valid && offer.String != colorName(mover) { // the opponent's offer lapses
		offer = pgtype.Text{}
	}
	g, err = q.ApplyGameMove(ctx, store.ApplyGameMoveParams{
		ID: g.ID, Fen: applied.FEN, Ply: g.Ply + 1, WhiteMs: res.WhiteMs, BlackMs: res.BlackMs,
		DeadlineAt: deadline, DrawOffer: offer, Now: ptz(now),
	})
	if err != nil {
		return nil, s.internal(err)
	}
	played := store.GameMove{GameID: g.ID, Ply: g.Ply - 1, Uci: req.Msg.Uci, San: applied.SAN, ClockMs: res.MoverMs, CreatedAt: ptz(now)}
	moves = append(moves, played)
	moveEv := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_MoveMade{MoveMade: &monarchv1.MoveMade{
		GameId: id.String(),
		Move: &monarchv1.Move{
			Ply: uint32(played.Ply), Uci: played.Uci, San: played.San, ClockMs: played.ClockMs, CreatedAt: timestamppb.New(now),
		},
		Fen:        g.Fen,
		Clock:      &monarchv1.Clock{WhiteMs: g.WhiteMs, BlackMs: g.BlackMs},
		ServerTime: timestamppb.New(now),
		Version:    uint64(g.Version),
	}}}

	var end *ended
	if applied.Outcome != chessrules.None {
		o := moveOutcome(applied.Outcome, mover)
		e, err := s.finish(ctx, tx, g, o, snap, now)
		if err != nil {
			return nil, s.internal(err)
		}
		g, end = e.Game, &e
	}
	white, black, err := s.loadPlayers(ctx, q, g, map[uuid.UUID]*store.User{})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := commit(ctx, tx); err != nil {
		return nil, s.internal(err)
	}

	pctx := context.WithoutCancel(ctx)
	if err := s.d.Bus.Publish(pctx, realtime.GameTopic(id), moveEv); err != nil {
		s.d.Log.Error("publish MoveMade", "err", err, "game", id)
	}
	if end != nil {
		s.announceEnd(ctx, *end)
	}
	return connect.NewResponse(&monarchv1.MakeMoveResponse{Game: toProto(g, white, black, moves, me)}), nil
}

func colorName(c chessrules.Color) string {
	if c == chessrules.White {
		return "white"
	}
	return "black"
}

// moveOutcome maps a rules outcome after mover's move to a game ending.
func moveOutcome(o chessrules.Outcome, mover chessrules.Color) outcome {
	out := outcome{Status: "finished", Result: "1/2-1/2"}
	switch o {
	case chessrules.Checkmate:
		out.Termination = "checkmate"
		out.Result = "1-0"
		if mover == chessrules.Black {
			out.Result = "0-1"
		}
	case chessrules.Stalemate:
		out.Termination = "stalemate"
	case chessrules.Repetition:
		out.Termination = "repetition"
	case chessrules.FiftyMoves:
		out.Termination = "fifty_moves"
	case chessrules.Insufficient:
		out.Termination = "insufficient"
	}
	return out
}

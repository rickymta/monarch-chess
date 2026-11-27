package game

import (
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/account"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/store"
)

func pg(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func statusProto(s string) monarchv1.GameStatus {
	switch s {
	case "waiting":
		return monarchv1.GameStatus_GAME_STATUS_WAITING
	case "active":
		return monarchv1.GameStatus_GAME_STATUS_ACTIVE
	case "finished":
		return monarchv1.GameStatus_GAME_STATUS_FINISHED
	case "aborted":
		return monarchv1.GameStatus_GAME_STATUS_ABORTED
	}
	return monarchv1.GameStatus_GAME_STATUS_UNSPECIFIED
}

func statusString(s monarchv1.GameStatus) (string, bool) {
	switch s {
	case monarchv1.GameStatus_GAME_STATUS_WAITING:
		return "waiting", true
	case monarchv1.GameStatus_GAME_STATUS_ACTIVE:
		return "active", true
	case monarchv1.GameStatus_GAME_STATUS_FINISHED:
		return "finished", true
	case monarchv1.GameStatus_GAME_STATUS_ABORTED:
		return "aborted", true
	}
	return "", false
}

func resultProto(s string) monarchv1.GameResult {
	switch s {
	case "1-0":
		return monarchv1.GameResult_GAME_RESULT_WHITE_WINS
	case "0-1":
		return monarchv1.GameResult_GAME_RESULT_BLACK_WINS
	case "1/2-1/2":
		return monarchv1.GameResult_GAME_RESULT_DRAW
	}
	return monarchv1.GameResult_GAME_RESULT_UNSPECIFIED
}

var terminations = map[string]monarchv1.Termination{
	"checkmate":    monarchv1.Termination_TERMINATION_CHECKMATE,
	"resign":       monarchv1.Termination_TERMINATION_RESIGN,
	"timeout":      monarchv1.Termination_TERMINATION_TIMEOUT,
	"abandon":      monarchv1.Termination_TERMINATION_ABANDON,
	"stalemate":    monarchv1.Termination_TERMINATION_STALEMATE,
	"repetition":   monarchv1.Termination_TERMINATION_REPETITION,
	"fifty_moves":  monarchv1.Termination_TERMINATION_FIFTY_MOVES,
	"insufficient": monarchv1.Termination_TERMINATION_INSUFFICIENT,
	"agreement":    monarchv1.Termination_TERMINATION_AGREEMENT,
	"aborted":      monarchv1.Termination_TERMINATION_ABORTED,
	"annulled":     monarchv1.Termination_TERMINATION_ANNULLED,
}

func colorProto(s string) monarchv1.Color {
	switch s {
	case "white":
		return monarchv1.Color_COLOR_WHITE
	case "black":
		return monarchv1.Color_COLOR_BLACK
	}
	return monarchv1.Color_COLOR_UNSPECIFIED
}

func ts(t pgtype.Timestamptz) *timestamppb.Timestamp {
	if !t.Valid {
		return nil
	}
	return timestamppb.New(t.Time)
}

// toProto converts a game row. The room code is only revealed to a player of
// the game while it is still waiting; everyone else gets an empty code.
func toProto(g store.Game, white, black *store.User, moves []store.GameMove, viewer uuid.UUID) *monarchv1.Game {
	return toProtoAs(account.Summary, g, white, black, moves, viewer)
}

// toStaffProto is toProto for the admin console: soft-deleted players keep
// their real names.
func toStaffProto(g store.Game, white, black *store.User, moves []store.GameMove, viewer uuid.UUID) *monarchv1.Game {
	return toProtoAs(account.FullSummary, g, white, black, moves, viewer)
}

func toProtoAs(sum func(store.User) *monarchv1.UserSummary, g store.Game, white, black *store.User, moves []store.GameMove, viewer uuid.UUID) *monarchv1.Game {
	out := &monarchv1.Game{
		Id:            uuid.UUID(g.ID.Bytes).String(),
		TimeControl:   &monarchv1.TimeControl{InitialSeconds: uint32(g.InitialSeconds), IncrementSeconds: uint32(g.IncrementSeconds)},
		Rated:         g.Rated,
		Status:        statusProto(g.Status),
		Result:        resultProto(g.Result.String),
		Termination:   terminations[g.Termination.String],
		Fen:           g.Fen,
		Clock:         &monarchv1.Clock{WhiteMs: g.WhiteMs, BlackMs: g.BlackMs},
		TurnStartedAt: ts(g.TurnStartedAt),
		DeadlineAt:    ts(g.DeadlineAt),
		Version:       uint64(g.Version),
		CreatedAt:     ts(g.CreatedAt),
		UpdatedAt:     ts(g.UpdatedAt),
		DrawOffer:     colorProto(g.DrawOffer.String),
		Loadout: &monarchv1.GameLoadout{
			WhitePieces_3D: g.WhitePieces3d.String,
			WhitePieces_2D: g.WhitePieces2d.String,
			BlackPieces_3D: g.BlackPieces3d.String,
			BlackPieces_2D: g.BlackPieces2d.String,
			Board:          g.Board.String,
		},
	}
	if white != nil {
		out.White = sum(*white)
	}
	if black != nil {
		out.Black = sum(*black)
	}
	if g.Category.Valid {
		out.Category = rating.Category(g.Category.String).Proto()
	}
	isPlayer := viewer != uuid.Nil &&
		((g.WhiteID.Valid && uuid.UUID(g.WhiteID.Bytes) == viewer) || (g.BlackID.Valid && uuid.UUID(g.BlackID.Bytes) == viewer))
	if g.Status == "waiting" && isPlayer {
		out.Code = g.Code.String
	}
	if len(moves) > 0 {
		out.Moves = make([]*monarchv1.Move, 0, len(moves))
		for _, m := range moves {
			out.Moves = append(out.Moves, &monarchv1.Move{
				Ply: uint32(m.Ply), Uci: m.Uci, San: m.San, ClockMs: m.ClockMs, CreatedAt: ts(m.CreatedAt),
			})
		}
	}
	return out
}

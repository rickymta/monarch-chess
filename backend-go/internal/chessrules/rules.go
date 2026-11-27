// Package chessrules wraps a chess library so the server owns the rules of a
// game. Library types never leak out of this package.
package chessrules

import (
	"errors"
	"strconv"
	"strings"

	"github.com/corentings/chess/v2"
)

// Color is a side of the board.
type Color int8

const (
	White Color = iota
	Black
)

// Opponent returns the other side.
func (c Color) Opponent() Color {
	if c == White {
		return Black
	}
	return White
}

// Outcome describes how a move ended the game, if it did.
type Outcome int

const (
	None Outcome = iota
	Checkmate
	Stalemate
	Repetition
	FiftyMoves
	Insufficient
)

// ErrIllegalMove is returned for malformed or illegal moves.
var ErrIllegalMove = errors.New("chessrules: illegal move")

const (
	repetitionsForDraw = 3
	fiftyMoveClock     = 100 // half-moves
)

// Board is the state of one game. It is not safe for concurrent use.
type Board struct {
	g *chess.Game
}

// Applied is the result of a successful move. On Checkmate the winner is the
// side that just moved.
type Applied struct {
	SAN     string
	FEN     string
	Outcome Outcome
}

// New returns a board at the standard initial position.
func New() *Board {
	return &Board{g: chess.NewGame()}
}

// Replay builds a board from the standard initial position by applying ucis in
// order. It fails with ErrIllegalMove at the first bad move.
func Replay(ucis []string) (*Board, error) {
	b := New()
	for _, u := range ucis {
		if _, err := b.Apply(u); err != nil {
			return nil, err
		}
	}
	return b, nil
}

// fromFEN builds a board from a FEN. Test-only: the server never builds a
// board from client-supplied state.
func fromFEN(fen string) (*Board, error) {
	opt, err := chess.FEN(fen)
	if err != nil {
		return nil, err
	}
	return &Board{g: chess.NewGame(opt)}, nil
}

// Turn returns the side to move.
func (b *Board) Turn() Color {
	if b.g.Position().Turn() == chess.Black {
		return Black
	}
	return White
}

// Ply returns the number of half-moves played.
func (b *Board) Ply() int {
	// The library's own Ply is off by one at the start, so derive it from the
	// FEN fullmove number: (fullmove-1)*2, plus one when Black is to move.
	f := strings.Fields(b.g.FEN())
	full, err := strconv.Atoi(f[5])
	if err != nil || full < 1 {
		return 0
	}
	ply := (full - 1) * 2
	if f[1] == "b" {
		ply++
	}
	return ply
}

// FEN returns the current position as FEN.
func (b *Board) FEN() string { return b.g.FEN() }

// Apply plays a move in UCI notation (e.g. "e2e4", "e7e8q"). An illegal or
// malformed move returns ErrIllegalMove and leaves the board unchanged.
func (b *Board) Apply(uci string) (Applied, error) {
	if b.g.Outcome() != chess.NoOutcome {
		return Applied{}, ErrIllegalMove
	}
	pre := b.g.Position()
	var uciN chess.UCINotation
	mv, err := uciN.Decode(pre, uci)
	if err != nil {
		return Applied{}, ErrIllegalMove
	}
	// Reject non-canonical spellings so the stored move list is stable.
	if uciN.Encode(pre, mv) != uci {
		return Applied{}, ErrIllegalMove
	}
	var sanN chess.AlgebraicNotation
	san := sanN.Encode(pre, mv)
	if err := b.g.Move(mv, nil); err != nil {
		return Applied{}, ErrIllegalMove
	}
	return Applied{SAN: san, FEN: b.g.FEN(), Outcome: b.outcome()}, nil
}

// outcome classifies the current position. Checkmate and stalemate take
// precedence over the draw rules, which the library only lets players claim,
// so repetition and the fifty-move rule are checked here.
func (b *Board) outcome() Outcome {
	switch b.g.Method() {
	case chess.Checkmate:
		return Checkmate
	case chess.Stalemate:
		return Stalemate
	case chess.InsufficientMaterial:
		return Insufficient
	}
	pos := b.g.Position()
	if pos.HalfMoveClock() >= fiftyMoveClock {
		return FiftyMoves
	}
	h := pos.ZobristHash()
	n := 0
	for _, p := range b.g.Positions() {
		if p != nil && p.ZobristHash() == h {
			n++
		}
	}
	if n >= repetitionsForDraw {
		return Repetition
	}
	return None
}

// CanMate reports whether side c could still deliver checkmate. It is an
// approximation: false only when c has no pawn, rook or queen and at most one
// minor piece. Two minor pieces always count as enough.
func (b *Board) CanMate(c Color) bool {
	want := chess.White
	if c == Black {
		want = chess.Black
	}
	minors := 0
	for _, p := range b.g.Position().Board().SquareMap() {
		if p.Color() != want {
			continue
		}
		switch p.Type() {
		case chess.Pawn, chess.Rook, chess.Queen:
			return true
		case chess.Knight, chess.Bishop:
			minors++
		}
	}
	return minors >= 2
}

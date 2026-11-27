package chessrules

import (
	"errors"
	"strings"
	"testing"
)

func play(t *testing.T, b *Board, ucis ...string) []Applied {
	t.Helper()
	out := make([]Applied, 0, len(ucis))
	for _, u := range ucis {
		a, err := b.Apply(u)
		if err != nil {
			t.Fatalf("Apply(%q): %v", u, err)
		}
		out = append(out, a)
	}
	return out
}

func mustFEN(t *testing.T, fen string) *Board {
	t.Helper()
	b, err := fromFEN(fen)
	if err != nil {
		t.Fatalf("fromFEN(%q): %v", fen, err)
	}
	return b
}

func TestColorOpponent(t *testing.T) {
	if White.Opponent() != Black || Black.Opponent() != White {
		t.Fatal("opponent mismatch")
	}
}

func TestFoolsMate(t *testing.T) {
	b := New()
	res := play(t, b, "f2f3", "e7e5", "g2g4", "d8h4")
	last := res[3]
	if last.Outcome != Checkmate {
		t.Fatalf("outcome = %v, want Checkmate", last.Outcome)
	}
	if last.SAN != "Qh4#" {
		t.Fatalf("SAN = %q", last.SAN)
	}
	if b.Turn() != White {
		t.Fatalf("turn = %v, want White", b.Turn())
	}
	if last.FEN != b.FEN() {
		t.Fatalf("Applied.FEN %q != b.FEN() %q", last.FEN, b.FEN())
	}
	for i := 0; i < 3; i++ {
		if res[i].Outcome != None {
			t.Fatalf("move %d outcome = %v", i, res[i].Outcome)
		}
	}
}

func TestPromotion(t *testing.T) {
	const fen = "8/4P3/8/8/8/8/k6K/8 w - - 0 1"
	b := mustFEN(t, fen)
	a, err := b.Apply("e7e8q")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(a.SAN, "e8=Q") {
		t.Fatalf("SAN = %q", a.SAN)
	}
	b = mustFEN(t, fen)
	if _, err := b.Apply("e7e8n"); err != nil {
		t.Fatalf("underpromotion: %v", err)
	}
	b = mustFEN(t, fen)
	before := b.FEN()
	if _, err := b.Apply("e7e8"); !errors.Is(err, ErrIllegalMove) {
		t.Fatalf("missing promo err = %v", err)
	}
	if b.FEN() != before {
		t.Fatal("state changed")
	}
}

func TestCastling(t *testing.T) {
	const fen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"
	for _, mv := range []string{"e1g1", "e1c1"} {
		b := mustFEN(t, fen)
		if _, err := b.Apply(mv); err != nil {
			t.Fatalf("%s: %v", mv, err)
		}
	}
	// Passing square f1 attacked by a black rook on f8.
	b := mustFEN(t, "5r1k/8/8/8/8/8/8/4K2R w K - 0 1")
	if _, err := b.Apply("e1g1"); !errors.Is(err, ErrIllegalMove) {
		t.Fatalf("castle through check err = %v", err)
	}
	// King moved away and back: rights are lost.
	b = mustFEN(t, fen)
	play(t, b, "e1e2", "a8a7", "e2e1", "a7a8")
	if _, err := b.Apply("e1g1"); !errors.Is(err, ErrIllegalMove) {
		t.Fatalf("castle after king moved err = %v", err)
	}
}

func TestEnPassant(t *testing.T) {
	b := New()
	play(t, b, "e2e4", "a7a6", "e4e5", "d7d5")
	a, err := b.Apply("e5d6")
	if err != nil {
		t.Fatalf("en passant: %v", err)
	}
	if a.SAN != "exd6" {
		t.Fatalf("SAN = %q", a.SAN)
	}

	b = New()
	play(t, b, "e2e4", "a7a6", "e4e5", "d7d5", "h2h3", "a6a5")
	if _, err := b.Apply("e5d6"); !errors.Is(err, ErrIllegalMove) {
		t.Fatalf("late en passant err = %v", err)
	}
}

func TestThreefoldRepetition(t *testing.T) {
	b := New()
	res := play(t, b, "g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8")
	for i, r := range res {
		want := None
		if i == 7 {
			want = Repetition
		}
		if r.Outcome != want {
			t.Fatalf("move %d outcome = %v, want %v", i+1, r.Outcome, want)
		}
	}
}

func TestFiftyMoveRule(t *testing.T) {
	b := mustFEN(t, "4k3/8/8/8/8/8/8/R3K3 w - - 99 80")
	a, err := b.Apply("a1a2")
	if err != nil {
		t.Fatal(err)
	}
	if a.Outcome != FiftyMoves {
		t.Fatalf("outcome = %v", a.Outcome)
	}
	// Clock 98 -> 99 stays None.
	b = mustFEN(t, "4k3/8/8/8/8/8/8/R3K3 w - - 98 80")
	if a, _ = b.Apply("a1a2"); a.Outcome != None {
		t.Fatalf("outcome = %v", a.Outcome)
	}
}

func TestCheckmateBeatsFiftyMoves(t *testing.T) {
	b := mustFEN(t, "6k1/5ppp/8/8/8/8/8/R3K3 w - - 99 80")
	a, err := b.Apply("a1a8")
	if err != nil {
		t.Fatal(err)
	}
	if a.Outcome != Checkmate {
		t.Fatalf("outcome = %v", a.Outcome)
	}
}

func TestStalemate(t *testing.T) {
	b := mustFEN(t, "7k/8/5K2/8/8/8/8/6Q1 w - - 0 1")
	a, err := b.Apply("g1g6")
	if err != nil {
		t.Fatal(err)
	}
	if a.Outcome != Stalemate {
		t.Fatalf("outcome = %v", a.Outcome)
	}
}

func TestInsufficientAfterCapture(t *testing.T) {
	b := mustFEN(t, "4k3/8/8/3n4/8/2N5/8/4K3 w - - 0 1")
	a, err := b.Apply("c3d5")
	if err != nil {
		t.Fatal(err)
	}
	if a.Outcome != Insufficient {
		t.Fatalf("outcome = %v", a.Outcome)
	}
}

func TestIllegalInputs(t *testing.T) {
	for _, in := range []string{"e2e5", "zz", "e7e5", "", "e2e4q", "e2e4 ", "E2E4"} {
		b := New()
		before := b.FEN()
		if _, err := b.Apply(in); !errors.Is(err, ErrIllegalMove) {
			t.Fatalf("Apply(%q) err = %v", in, err)
		}
		if b.FEN() != before || b.Ply() != 0 {
			t.Fatalf("state changed after %q", in)
		}
	}
}

func TestReplay(t *testing.T) {
	b, err := Replay([]string{"f2f3", "e7e5", "g2g4", "d8h4"})
	if err != nil {
		t.Fatal(err)
	}
	if b.Ply() != 4 {
		t.Fatalf("ply = %d", b.Ply())
	}
	if _, err := Replay([]string{"e2e4", "e2e4"}); !errors.Is(err, ErrIllegalMove) {
		t.Fatalf("err = %v", err)
	}
	b, err = Replay(nil)
	if err != nil || b.Ply() != 0 || b.Turn() != White {
		t.Fatalf("empty replay: %v %v", b, err)
	}
}

func TestPlyAndTurn(t *testing.T) {
	b := New()
	play(t, b, "e2e4")
	if b.Ply() != 1 || b.Turn() != Black {
		t.Fatalf("ply=%d turn=%v", b.Ply(), b.Turn())
	}
}

func TestCanMate(t *testing.T) {
	tests := []struct {
		name string
		fen  string
		c    Color
		want bool
	}{
		{"king only", "4k3/8/8/8/8/8/8/4K3 w - - 0 1", White, false},
		{"knight", "4k3/8/8/8/8/8/8/3NK3 w - - 0 1", White, false},
		{"bishop", "4k3/8/8/8/8/8/8/3BK3 w - - 0 1", White, false},
		{"pawn", "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", White, true},
		{"rook", "4k3/8/8/8/8/8/8/3RK3 w - - 0 1", White, true},
		{"queen", "4k3/8/8/8/8/8/8/3QK3 w - - 0 1", White, true},
		{"two knights", "4k3/8/8/8/8/8/8/2NNK3 w - - 0 1", White, true},
		{"black side", "3nk3/8/8/8/8/8/8/4K3 w - - 0 1", Black, false},
		{"black two minors", "2bnk3/8/8/8/8/8/8/4K3 w - - 0 1", Black, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := mustFEN(t, tt.fen).CanMate(tt.c); got != tt.want {
				t.Fatalf("CanMate = %v, want %v", got, tt.want)
			}
		})
	}
}

package game

import (
	"testing"

	"monarch/backend/internal/chessrules"
)

func TestLossOutcome(t *testing.T) {
	cases := []struct {
		loser chessrules.Color
		mate  bool
		term  string
		want  outcome
	}{
		{chessrules.White, true, "timeout", outcome{"finished", "0-1", "timeout"}},
		{chessrules.Black, true, "abandon", outcome{"finished", "1-0", "abandon"}},
		{chessrules.White, false, "abandon", outcome{"finished", "1/2-1/2", "abandon"}},
	}
	for _, c := range cases {
		if got := lossOutcome(c.loser, c.mate, c.term); got != c.want {
			t.Errorf("lossOutcome(%v,%v,%q) = %+v, want %+v", c.loser, c.mate, c.term, got, c.want)
		}
	}
}

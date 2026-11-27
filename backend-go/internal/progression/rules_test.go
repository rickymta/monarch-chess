package progression

import (
	"testing"
	"time"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/settings"
)

var defParams = Params{XPWin: 30, XPDraw: 20, XPLoss: 10, RankWin: 20, RankDraw: 3, RankLoss: 15, UpsetPerTier: 5, UpsetMax: 15, RankMinPly: 20}

func TestLevelForXP(t *testing.T) {
	cases := []struct {
		xp            int64
		level         int
		into, forNext int64
	}{{0, 1, 0, 100}, {99, 1, 99, 100}, {100, 2, 0, 200}, {300, 3, 0, 300}, {599, 3, 299, 300}, {-5, 1, 0, 100}}
	for _, c := range cases {
		l, i, f := LevelForXP(c.xp)
		if l != c.level || i != c.into || f != c.forNext {
			t.Errorf("LevelForXP(%d)=(%d,%d,%d) want (%d,%d,%d)", c.xp, l, i, f, c.level, c.into, c.forNext)
		}
	}
}

func TestXPForGame(t *testing.T) {
	cases := []struct {
		r    Result
		term string
		ply  int
		want int
	}{
		{Win, "checkmate", 4, 30}, {Loss, "checkmate", 4, 10}, {Draw, "repetition", 30, 20},
		{Win, "resign", 19, 0}, {Loss, "resign", 19, 0}, {Win, "resign", 20, 30},
		{Win, "abandon", 10, 0}, {Win, "timeout", 2, 30},
		{Draw, "agreement", 10, 0}, {Draw, "agreement", 20, 20}, {Win, "checkmate", 7, 30},
	}
	for _, c := range cases {
		if got := XPForGame(c.r, c.term, c.ply, defParams); got != c.want {
			t.Errorf("XPForGame(%v,%s,%d)=%d want %d", c.r, c.term, c.ply, got, c.want)
		}
	}
}

func TestRankCounts(t *testing.T) {
	cases := []struct {
		term string
		ply  int
		want bool
	}{{"agreement", 10, false}, {"agreement", 20, true}, {"resign", 19, false}, {"checkmate", 4, true}, {"timeout", 3, true}}
	for _, c := range cases {
		if got := RankCounts(c.term, c.ply, defParams); got != c.want {
			t.Errorf("RankCounts(%s,%d)=%v want %v", c.term, c.ply, got, c.want)
		}
	}
}

func TestTierOf(t *testing.T) {
	cases := []struct {
		pts  int
		tier Tier
		div  int
	}{{0, Pawn, 3}, {99, Pawn, 3}, {100, Pawn, 2}, {299, Pawn, 1}, {300, Knight, 3}, {1199, Rook, 1}, {1200, Queen, 3}, {1499, Queen, 1}, {1500, King, 0}, {9000, King, 0}}
	for _, c := range cases {
		tr, d := TierOf(c.pts)
		if tr != c.tier || d != c.div {
			t.Errorf("TierOf(%d)=(%v,%d) want (%v,%d)", c.pts, tr, d, c.tier, c.div)
		}
	}
}

func TestRankDelta(t *testing.T) {
	cases := []struct {
		r        Result
		self, op int
		want     int
	}{{Win, 0, 0, 20}, {Win, 0, 600, 30}, {Win, 0, 1500, 35}, {Win, 1500, 0, 20}, {Draw, 0, 0, 3}, {Loss, 0, 0, -15}}
	for _, c := range cases {
		if got := RankDelta(c.r, c.self, c.op, defParams); got != c.want {
			t.Errorf("RankDelta(%v,%d,%d)=%d want %d", c.r, c.self, c.op, got, c.want)
		}
	}
}

func TestApplyRank(t *testing.T) {
	cases := [][3]int{{310, -15, 300}, {300, -15, 300}, {0, -15, 0}, {290, 20, 310}, {1505, -15, 1500}}
	for _, c := range cases {
		if got := ApplyRank(c[0], c[1]); got != c[2] {
			t.Errorf("ApplyRank(%d,%d)=%d want %d", c[0], c[1], got, c[2])
		}
	}
}

func TestSeasonFor(t *testing.T) {
	id, _, _ := SeasonFor(time.Date(2026, 11, 30, 16, 59, 59, 0, time.UTC))
	if id != "2026-11" {
		t.Errorf("id=%s", id)
	}
	id, s, e := SeasonFor(time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC))
	ws := time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC)
	we := time.Date(2026, 12, 31, 17, 0, 0, 0, time.UTC)
	if id != "2026-12" || !s.Equal(ws) || !e.Equal(we) || s.Location() != time.UTC || e.Location() != time.UTC {
		t.Errorf("got %s %v %v", id, s, e)
	}
}

func TestSeasonStartPoints(t *testing.T) {
	if SeasonStartPoints(1350) != 1050 || SeasonStartPoints(200) != 0 {
		t.Error("bad season start points")
	}
}

func TestRewardTiers(t *testing.T) {
	cases := []struct {
		peak int
		want []Tier
	}{{250, nil}, {650, []Tier{Knight, Bishop}}, {1600, []Tier{Knight, Bishop, Rook, Queen, King}}}
	for _, c := range cases {
		got := RewardTiers(c.peak)
		if len(got) != len(c.want) {
			t.Errorf("RewardTiers(%d)=%v want %v", c.peak, got, c.want)
			continue
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Errorf("RewardTiers(%d)=%v want %v", c.peak, got, c.want)
			}
		}
	}
}

func TestTierKeys(t *testing.T) {
	for tr := Pawn; tr <= King; tr++ {
		got, ok := TierFromKey(tr.Key())
		if !ok || got != tr {
			t.Errorf("round trip %v", tr)
		}
	}
	if _, ok := TierFromKey("x"); ok {
		t.Error("x should be invalid")
	}
}

func TestTierProto(t *testing.T) {
	want := map[Tier]monarchv1.RankTier{
		Pawn: monarchv1.RankTier_RANK_TIER_PAWN, Knight: monarchv1.RankTier_RANK_TIER_KNIGHT,
		Bishop: monarchv1.RankTier_RANK_TIER_BISHOP, Rook: monarchv1.RankTier_RANK_TIER_ROOK,
		Queen: monarchv1.RankTier_RANK_TIER_QUEEN, King: monarchv1.RankTier_RANK_TIER_KING,
	}
	for tier, w := range want {
		if got := tier.Proto(); got != w {
			t.Errorf("%v.Proto() = %v, want %v", tier, got, w)
		}
	}
	if Tier(99).Proto() != monarchv1.RankTier_RANK_TIER_UNSPECIFIED {
		t.Error("out-of-range tier should be UNSPECIFIED")
	}
}

func TestParamsFrom(t *testing.T) {
	if got := ParamsFrom(settings.Defaults()); got != defParams {
		t.Fatalf("ParamsFrom(Defaults()) = %+v, want %+v", got, defParams)
	}
}

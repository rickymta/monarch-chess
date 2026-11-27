package game_test

import (
	"testing"
	"time"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/testenv"
)

// pairMate plays a rated fool's-mate game between w (white) and b and returns
// the GameEnded event seen by b.
func pairMate(t *testing.T, w, b *testenv.Player, tcl *monarchv1.TimeControl) (string, *monarchv1.GameEnded) {
	t.Helper()
	g, err := create(t, w, tcl, true, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := join(b, g.Code); err != nil {
		t.Fatal(err)
	}
	bw := b.Dial(t)
	foolsMate(t, w, b, g.Id)
	ev := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil }).GetGameEnded()
	return g.Id, ev
}

func ratingChanges(t *testing.T, api *testenv.API, gid string) int {
	return count(t, api, `SELECT count(*) FROM rating_changes WHERE game_id = $1::uuid`, gid)
}

func TestEloPairCap(t *testing.T) {
	api, clk := start(t)
	w := api.NewPlayer(t, "capw", testenv.Verified())
	b := api.NewPlayer(t, "capb", testenv.Verified())
	for i := 1; i <= 3; i++ {
		gid, ev := pairMate(t, w, b, tc(180, 0))
		if ev.WhiteRatingDelta == 0 || ev.BlackRatingDelta == 0 || ratingChanges(t, api, gid) != 2 {
			t.Fatalf("game %d: deltas %d/%d changes %d", i, ev.WhiteRatingDelta, ev.BlackRatingDelta, ratingChanges(t, api, gid))
		}
	}
	gid, ev := pairMate(t, w, b, tc(180, 0))
	if ev.WhiteRatingDelta != 0 || ev.BlackRatingDelta != 0 || ratingChanges(t, api, gid) != 0 {
		t.Fatalf("game 4: deltas %d/%d changes %d", ev.WhiteRatingDelta, ev.BlackRatingDelta, ratingChanges(t, api, gid))
	}
	if n := count(t, api, `SELECT games FROM ratings WHERE category = 'blitz' AND user_id = $1`, w.ID); n != 3 {
		t.Fatalf("ratings.games = %d, want 3", n)
	}
	clk.Advance(8 * time.Hour) // 17:00 VN -> 01:00 VN next day
	gid, ev = pairMate(t, w, b, tc(180, 0))
	if ev.WhiteRatingDelta == 0 || ratingChanges(t, api, gid) != 2 {
		t.Fatalf("game 5: deltas %d/%d changes %d", ev.WhiteRatingDelta, ev.BlackRatingDelta, ratingChanges(t, api, gid))
	}
}

func TestEloPairCapPerCategory(t *testing.T) {
	api, _ := start(t)
	w := api.NewPlayer(t, "catw", testenv.Verified())
	b := api.NewPlayer(t, "catb", testenv.Verified())
	for i := 0; i < 3; i++ {
		pairMate(t, w, b, tc(180, 0))
	}
	gid, ev := pairMate(t, w, b, tc(60, 0))
	if ev.WhiteRatingDelta == 0 || ratingChanges(t, api, gid) != 2 {
		t.Fatalf("bullet: deltas %d/%d changes %d", ev.WhiteRatingDelta, ev.BlackRatingDelta, ratingChanges(t, api, gid))
	}
}

// Email verification is not required for rated games: unverified players can
// create and join rated rooms and their Elo changes when the game ends.
func TestEloUnverifiedPlayers(t *testing.T) {
	api, _ := start(t)
	w := api.NewPlayer(t, "unvw")
	b := api.NewPlayer(t, "unvb")
	gid, ev := pairMate(t, w, b, tc(180, 0))
	if ev.WhiteRatingDelta == 0 || ev.BlackRatingDelta == 0 || ratingChanges(t, api, gid) != 2 {
		t.Fatalf("deltas %d/%d changes %d", ev.WhiteRatingDelta, ev.BlackRatingDelta, ratingChanges(t, api, gid))
	}
	if n := count(t, api, `SELECT games FROM ratings WHERE category = 'blitz' AND user_id = $1`, b.ID); n != 1 {
		t.Fatalf("ratings.games = %d, want 1", n)
	}
}

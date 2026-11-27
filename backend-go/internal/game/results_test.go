package game_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/testenv"
)

func guestGame(t *testing.T, g *testenv.Guest, id string) *monarchv1.Game {
	t.Helper()
	res, err := g.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: id}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Game
}

func listMine(t *testing.T, p *testenv.Player, id string) *monarchv1.Game {
	t.Helper()
	res, err := p.Game.ListMyGames(context.Background(), connect.NewRequest(&monarchv1.ListMyGamesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, g := range res.Msg.Games {
		if g.Id == id {
			return g
		}
	}
	t.Fatalf("game %s not in ListMyGames", id)
	return nil
}

func TestGameOutcomeAfterRatedMate(t *testing.T) {
	api, _ := start(t)
	w := api.NewPlayer(t, "outw", testenv.Verified())
	b := api.NewPlayer(t, "outb", testenv.Verified())
	id, ev := pairMate(t, w, b, tc(180, 0))
	if ev.WhiteRatingDelta == 0 || ev.BlackRatingDelta == 0 || ev.WhiteRatingDelta*ev.BlackRatingDelta >= 0 {
		t.Fatalf("event deltas %d/%d", ev.WhiteRatingDelta, ev.BlackRatingDelta)
	}
	snap, err := api.App.Settings.Get(context.Background())
	if err != nil {
		t.Fatal(err)
	}

	// Black mated white. Before progression runs only Elo and points are known.
	o := get(t, b, id).Game.Outcome
	if o == nil {
		t.Fatal("winner outcome is nil")
	}
	if o.WhiteRatingDelta != ev.WhiteRatingDelta || o.BlackRatingDelta != ev.BlackRatingDelta {
		t.Fatalf("deltas %d/%d, want %d/%d", o.WhiteRatingDelta, o.BlackRatingDelta, ev.WhiteRatingDelta, ev.BlackRatingDelta)
	}
	if o.PointsAwarded != snap.WinPoints || o.PointsAwarded == 0 {
		t.Fatalf("points_awarded = %d, want %d", o.PointsAwarded, snap.WinPoints)
	}
	if o.ProgressionReady || o.XpGained != 0 {
		t.Fatalf("progression ready before processing: %+v", o)
	}

	if _, err := api.App.Progression.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	win := get(t, b, id).Game.Outcome
	if !win.ProgressionReady || win.XpGained != int64(snap.XPWin) || win.XpGained <= 0 {
		t.Fatalf("winner progression: %+v (xp_win %d)", win, snap.XPWin)
	}
	if win.Tier == monarchv1.RankTier_RANK_TIER_UNSPECIFIED || win.RankDelta <= 0 {
		t.Fatalf("winner rank: %+v", win)
	}
	loss := get(t, w, id).Game.Outcome
	if !loss.ProgressionReady || loss.XpGained != int64(snap.XPLoss) {
		t.Fatalf("loser progression: %+v (xp_loss %d)", loss, snap.XPLoss)
	}
	if loss.PointsAwarded != win.PointsAwarded {
		t.Fatalf("points differ: %d vs %d", loss.PointsAwarded, win.PointsAwarded)
	}
}

func TestGameOutcomeViewerScoped(t *testing.T) {
	api, _ := start(t)
	w := api.NewPlayer(t, "vsw", testenv.Verified())
	b := api.NewPlayer(t, "vsb", testenv.Verified())
	third := api.NewPlayer(t, "vst")
	id, _ := pairMate(t, w, b, tc(180, 0))
	if _, err := api.App.Progression.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := get(t, b, id).Game.Outcome
	if want == nil || !want.ProgressionReady {
		t.Fatalf("player outcome: %+v", want)
	}
	for name, got := range map[string]*monarchv1.GameOutcome{
		"third": get(t, third, id).Game.Outcome,
		"guest": guestGame(t, api.Guest(), id).Outcome,
	} {
		if got == nil {
			t.Fatalf("%s: outcome nil", name)
		}
		if got.WhiteRatingDelta != want.WhiteRatingDelta || got.BlackRatingDelta != want.BlackRatingDelta || got.PointsAwarded != want.PointsAwarded {
			t.Fatalf("%s: %+v differs from %+v", name, got, want)
		}
		if got.XpGained != 0 || got.ProgressionReady || got.RankPoints != 0 {
			t.Fatalf("%s sees progression: %+v", name, got)
		}
	}
}

func TestListMyGamesCarriesOutcome(t *testing.T) {
	api, _ := start(t)
	w := api.NewPlayer(t, "lmw", testenv.Verified())
	b := api.NewPlayer(t, "lmb", testenv.Verified())
	id, _ := pairMate(t, w, b, tc(180, 0))
	if _, err := api.App.Progression.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := get(t, b, id).Game.Outcome
	got := listMine(t, b, id).Outcome
	if want == nil || got == nil {
		t.Fatalf("outcomes: get %v list %v", want, got)
	}
	if got.String() != want.String() {
		t.Fatalf("list %v != get %v", got, want)
	}
}

func TestGameOutcomeUnsetWhenNotFinished(t *testing.T) {
	api, _ := start(t)
	w, b, active := startGame(t, api, tc(180, 0), true)
	if o := get(t, w, active).Game.Outcome; o != nil {
		t.Fatalf("active game has outcome %v", o)
	}
	if o := listMine(t, b, active).Outcome; o != nil {
		t.Fatalf("active game in list has outcome %v", o)
	}
	w2, _, aborted := startGame(t, api, tc(180, 0), false)
	if _, err := abort(w2, aborted); err != nil {
		t.Fatal(err)
	}
	if o := get(t, w2, aborted).Game.Outcome; o != nil {
		t.Fatalf("aborted game has outcome %v", o)
	}

	// A casual game that finishes has an outcome with zero Elo change.
	cw, cb, casual := startGame(t, api, tc(180, 0), false)
	foolsMate(t, cw, cb, casual)
	o := get(t, cb, casual).Game.Outcome
	if o == nil {
		t.Fatal("finished casual game has no outcome")
	}
	if o.WhiteRatingDelta != 0 || o.BlackRatingDelta != 0 {
		t.Fatalf("casual deltas %d/%d", o.WhiteRatingDelta, o.BlackRatingDelta)
	}
}

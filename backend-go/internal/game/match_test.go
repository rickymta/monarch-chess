package game_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/game"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/testenv"
)

func startMatch(api *testenv.API, a, b *testenv.Player, tcl settings.TimeControl, rated bool) (*monarchv1.Game, error) {
	return api.App.Game.StartMatch(context.Background(), game.MatchRequest{A: a.ID, B: b.ID, TC: tcl, Rated: rated}, settings.Defaults())
}

func unavailable(t *testing.T, err error) []uuid.UUID {
	t.Helper()
	var u game.ErrUnavailable
	if !errors.As(err, &u) {
		t.Fatalf("err = %v, want game.ErrUnavailable", err)
	}
	return u.Users
}

func TestStartMatch(t *testing.T) {
	api, clk := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())
	a.Grant(t, 100000)
	cat, err := a.Shop.ListCatalog(ctx, connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	var board string
	for _, it := range cat.Msg.Items {
		if it.Kind == monarchv1.CatalogKind_CATALOG_KIND_BOARD && !it.IsDefault && !it.RewardOnly && it.Price > 0 {
			board = it.Id
			break
		}
	}
	if board == "" {
		t.Fatal("no purchasable board")
	}
	if _, err := a.Shop.Buy(ctx, connect.NewRequest(&monarchv1.BuyRequest{ItemId: board})); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{Board: board}})); err != nil {
		t.Fatal(err)
	}
	wa, wb := a.Dial(t), b.Dial(t)

	g, err := startMatch(api, a, b, settings.TimeControl{InitialSeconds: 180}, true)
	if err != nil {
		t.Fatal(err)
	}
	if g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE || !g.Rated || g.Code != "" || g.Category != monarchv1.RatingCategory_RATING_CATEGORY_BLITZ {
		t.Fatalf("game = %+v", g)
	}
	if got, want := g.DeadlineAt.AsTime(), clk.Now().Add(settings.Defaults().FirstMoveTimeout); !got.Equal(want) {
		t.Fatalf("deadline %v, want %v", got, want)
	}
	// A (the first in the queue) plays white; the board follows the white player.
	if g.White.Id != a.ID.String() || g.Black.Id != b.ID.String() {
		t.Fatalf("white=%s black=%s, want A white", g.White.Id, g.Black.Id)
	}
	if g.Loadout.Board != board {
		t.Fatalf("board=%s, want white player's %s", g.Loadout.Board, board)
	}
	var source string
	var creator uuid.UUID
	var code *string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT source, creator_id, code FROM games WHERE id = $1`, g.Id).Scan(&source, &creator, &code); err != nil {
		t.Fatal(err)
	}
	if source != "queue" || code != nil || creator.String() != g.White.Id {
		t.Fatalf("source=%q code=%v creator=%v", source, code, creator)
	}
	for _, p := range []*testenv.Player{a, b} {
		if activeGameID(t, p) != g.Id {
			t.Fatalf("%v has no current game", p.ID)
		}
	}
	for _, w := range []*testenv.WS{wa, wb} {
		gs := w.WaitFor(t, func(ev *monarchv1.ServerEvent) bool { return ev.GetGameStarted() != nil }).GetGameStarted()
		mf := w.WaitFor(t, func(ev *monarchv1.ServerEvent) bool { return ev.GetMatchFound() != nil }).GetMatchFound()
		if gs.Game.Id != g.Id || mf.GameId != g.Id {
			t.Fatalf("events for %q/%q, want %q", gs.Game.Id, mf.GameId, g.Id)
		}
	}
}

func TestStartMatchUnavailable(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	ok := api.NewPlayer(t, "alice", testenv.Verified())
	busy := api.NewPlayer(t, "bob", testenv.Verified())
	unverified := api.NewPlayer(t, "carol")
	banned := api.NewPlayer(t, "dave", testenv.Verified())
	if _, err := create(t, busy, tc(300, 0), false, monarchv1.Color_COLOR_WHITE); err != nil {
		t.Fatal(err)
	}
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE users SET banned_until = 'infinity' WHERE id = $1`, banned.ID); err != nil {
		t.Fatal(err)
	}
	blitz := settings.TimeControl{InitialSeconds: 180}

	got := unavailable(t, errOf(startMatch(api, ok, busy, blitz, false)))
	if len(got) != 1 || got[0] != busy.ID {
		t.Fatalf("busy: %v", got)
	}
	// Email verification is not required for rated games.
	if _, err := startMatch(api, ok, unverified, blitz, true); err != nil {
		t.Fatalf("rated with unverified: %v", err)
	}
	// Both unavailable: listed in ascending id order.
	got = unavailable(t, errOf(startMatch(api, busy, banned, blitz, false)))
	if len(got) != 2 || got[0].String() > got[1].String() {
		t.Fatalf("both: %v", got)
	}
	// A soft-deleted account cannot be matched either.
	gone := api.NewPlayer(t, "erin", testenv.Verified())
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE users SET deleted_at = now() WHERE id = $1`, gone.ID); err != nil {
		t.Fatal(err)
	}
	free := api.NewPlayer(t, "frank", testenv.Verified())
	got = unavailable(t, errOf(startMatch(api, free, gone, blitz, false)))
	if len(got) != 1 || got[0] != gone.ID {
		t.Fatalf("deleted: %v", got)
	}
	// Nothing was created for the failed attempts: only busy's room and the rated game.
	var n int
	if err := api.Env.Pool.QueryRow(ctx, `SELECT count(*) FROM games`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("games = %d, %v", n, err)
	}
}

func errOf(_ *monarchv1.Game, err error) error { return err }

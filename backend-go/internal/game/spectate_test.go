package game_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/testenv"
)

func watch(g *testenv.Guest, gameID, connID string) error {
	_, err := g.Game.WatchGame(context.Background(), connect.NewRequest(&monarchv1.WatchGameRequest{GameId: gameID, ConnectionId: connID}))
	return err
}

func unwatch(g *testenv.Guest, gameID, connID string) error {
	_, err := g.Game.UnwatchGame(context.Background(), connect.NewRequest(&monarchv1.UnwatchGameRequest{GameId: gameID, ConnectionId: connID}))
	return err
}

func guestGet(t *testing.T, g *testenv.Guest, id string) (*monarchv1.GetGameResponse, error) {
	t.Helper()
	res, err := g.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: id}))
	if err != nil {
		return nil, err
	}
	return res.Msg, nil
}

// pair returns the players of a matchmade game by colour.
func pair(a, b *testenv.Player, g *monarchv1.Game) (white, black *testenv.Player) {
	if g.White.Id == a.ID.String() {
		return a, b
	}
	return b, a
}

func TestGuestWatchesLiveGame(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())
	g, err := startMatch(api, a, b, settings.TimeControl{InitialSeconds: 180}, true)
	if err != nil {
		t.Fatal(err)
	}
	white, black := pair(a, b, g)

	guest := api.Guest()
	ws := guest.Dial(t)
	list, err := guest.Game.ListLiveGames(ctx, connect.NewRequest(&monarchv1.ListLiveGamesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if list.Msg.Page.GetTotal() != 1 || len(list.Msg.Games) != 1 || list.Msg.Games[0].Id != g.Id {
		t.Fatalf("live list = %+v", list.Msg)
	}
	if len(list.Msg.Games[0].Moves) != 0 || list.Msg.Games[0].White.GetId() != white.ID.String() || list.Msg.Games[0].Black.GetId() != black.ID.String() {
		t.Fatalf("live entry = %+v", list.Msg.Games[0])
	}
	if err := watch(guest, g.Id, ws.ConnID); err != nil {
		t.Fatal(err)
	}
	// WatchGame applies asynchronously through the hub.
	time.Sleep(300 * time.Millisecond)
	mustMove(t, white, g.Id, "e2e4", 0)
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetMoveMade() != nil })
	if ev.GetMoveMade().GetMove().GetUci() != "e2e4" {
		t.Fatalf("move event = %+v", ev)
	}
	mustMove(t, black, g.Id, "e7e5", 1)
	if _, err := black.Game.Resign(ctx, connect.NewRequest(&monarchv1.ResignRequest{GameId: g.Id})); err != nil {
		t.Fatal(err)
	}
	ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil })

	got, err := guestGet(t, guest, g.Id)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Game.Moves) != 2 || got.Game.Moves[0].Uci != "e2e4" || got.Game.Code != "" {
		t.Fatalf("guest game = %+v", got.Game)
	}
}

func TestPrivateRoomNotListedButWatchable(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	white, black, id := startGame(t, api, tc(180, 0), false)
	guest := api.Guest()
	ws := guest.Dial(t)
	list, err := guest.Game.ListLiveGames(ctx, connect.NewRequest(&monarchv1.ListLiveGamesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Msg.Games) != 0 || list.Msg.Page.GetTotal() != 0 {
		t.Fatalf("private room listed: %+v", list.Msg)
	}
	if err := watch(guest, id, ws.ConnID); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	mustMove(t, white, id, "e2e4", 0)
	ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetMoveMade() != nil })
	_ = black
}

func TestWaitingRoomHiddenFromOthers(t *testing.T) {
	api, _ := start(t)
	owner := api.NewPlayer(t, "owner")
	other := api.NewPlayer(t, "other")
	g, err := create(t, owner, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	_, err = guestGet(t, api.Guest(), g.Id)
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
	_, err = other.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: g.Id}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
	if got := get(t, owner, g.Id); got.Game.Code == "" {
		t.Fatal("owner must see the room code")
	}
	guest := api.Guest()
	ws := guest.Dial(t)
	wantCode(t, watch(guest, g.Id, ws.ConnID), connect.CodeNotFound, apperr.MsgGameNotFound)
}

func TestWatchFinishedGame(t *testing.T) {
	api, _ := start(t)
	white, black, id := startGame(t, api, tc(180, 0), false)
	mustMove(t, white, id, "e2e4", 0)
	mustMove(t, black, id, "e7e5", 1)
	if _, err := black.Game.Resign(context.Background(), connect.NewRequest(&monarchv1.ResignRequest{GameId: id})); err != nil {
		t.Fatal(err)
	}
	guest := api.Guest()
	ws := guest.Dial(t)
	wantCode(t, watch(guest, id, ws.ConnID), connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	if err := unwatch(guest, id, ws.ConnID); err != nil {
		t.Fatalf("unwatch finished: %v", err)
	}
}

func TestWatchInvalidConnectionID(t *testing.T) {
	api, _ := start(t)
	_, _, id := startGame(t, api, tc(180, 0), false)
	guest := api.Guest()
	wantCode(t, watch(guest, id, "not-a-uuid"), connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	wantCode(t, unwatch(guest, id, "not-a-uuid"), connect.CodeInvalidArgument, apperr.MsgInvalidInput)
}

func TestUnwatchStopsEvents(t *testing.T) {
	api, _ := start(t)
	white, black, id := startGame(t, api, tc(180, 0), false)
	guest := api.Guest()
	ws := guest.Dial(t)
	if err := watch(guest, id, ws.ConnID); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	mustMove(t, white, id, "e2e4", 0)
	ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetMoveMade() != nil })
	if err := unwatch(guest, id, ws.ConnID); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	mustMove(t, black, id, "e7e5", 1)
	for _, ev := range ws.Drain(500 * time.Millisecond) {
		if ev.GetMoveMade() != nil {
			t.Fatalf("received %+v after unwatch", ev)
		}
	}
}

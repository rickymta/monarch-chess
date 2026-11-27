package matchmaking_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/matchmaking"
	"monarch/backend/internal/testenv"
)

func isAnnouncement(ev *monarchv1.ServerEvent) bool { return ev.GetAnnouncement() != nil }
func isQueueStatus(ev *monarchv1.ServerEvent) bool  { return ev.GetQueueStatus() != nil }
func isGameEnded(ev *monarchv1.ServerEvent) bool    { return ev.GetGameEnded() != nil }

func TestMaintenanceClearsQueueKeepsGames(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	b := api.NewPlayer(t, "Bob", testenv.Verified())
	c := api.NewPlayer(t, "Carol", testenv.Verified())
	d := api.NewPlayer(t, "Dave", testenv.Verified())
	wa, wb, wc, wd := a.Dial(t), b.Dial(t), c.Dial(t), d.Dial(t)

	// A and B get matched into a live game.
	if err := join(a, 180, 0, true); err != nil {
		t.Fatal(err)
	}
	if err := join(b, 180, 0, true); err != nil {
		t.Fatal(err)
	}
	tick(t, api)
	ma := wa.WaitFor(t, isMatchFound).GetMatchFound()
	wb.WaitFor(t, isMatchFound)
	gameID := ma.GameId
	white, black := a, b
	if ma.Color == monarchv1.Color_COLOR_BLACK {
		white, black = b, a
	}

	// C and D wait in two different pools (nobody to pair with).
	if err := join(c, 300, 0, false); err != nil {
		t.Fatal(err)
	}
	if err := join(d, 600, 5, true); err != nil {
		t.Fatal(err)
	}
	if !queued(t, api, c) || !queued(t, api, d) {
		t.Fatal("c and d should be queued")
	}

	// Maintenance on: everyone is told on the system topic.
	if err := api.App.System.SetMaintenance(ctx, true, "Bảo trì", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	for _, w := range []*testenv.WS{wa, wb, wc, wd} {
		ev := w.WaitFor(t, isAnnouncement)
		if an := ev.GetAnnouncement(); ev.Topic != "system" || !an.Maintenance || an.Message != "Bảo trì" {
			t.Fatalf("announcement: topic=%s %+v", ev.Topic, an)
		}
	}

	// The worker drops the queue and tells the waiting players.
	tick(t, api)
	for _, w := range []*testenv.WS{wc, wd} {
		ev := w.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return isQueueStatus(e) && !e.GetQueueStatus().InQueue })
		if ev.GetQueueStatus().InQueue {
			t.Fatal("still in queue")
		}
	}
	if queued(t, api, c) || queued(t, api, d) {
		t.Fatal("players still queued")
	}
	pools, err := api.App.Queue.Pools(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range pools {
		if n, _ := api.App.Queue.Size(ctx, p); n != 0 {
			t.Fatalf("pool %+v size %d", p, n)
		}
	}

	// New queue joins and new rooms are refused.
	wantErr(t, join(c, 300, 0, false), connect.CodeFailedPrecondition, apperr.MsgMaintenance)
	_, err = d.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{TimeControl: tcp(300, 0)}))
	wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgMaintenance)

	// The running game is unaffected: white moves, black resigns.
	if _, err := white.Game.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{GameId: gameID, Uci: "e2e4", ExpectedPly: 0})); err != nil {
		t.Fatalf("move during maintenance: %v", err)
	}
	// Resign is only allowed once both sides have moved (before that: Abort).
	if _, err := black.Game.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{GameId: gameID, Uci: "e7e5", ExpectedPly: 1})); err != nil {
		t.Fatalf("reply during maintenance: %v", err)
	}
	if _, err := black.Game.Resign(ctx, connect.NewRequest(&monarchv1.ResignRequest{GameId: gameID})); err != nil {
		t.Fatalf("resign during maintenance: %v", err)
	}
	if ev := wa.WaitFor(t, isGameEnded); ev.GetGameEnded().GameId != gameID {
		t.Fatalf("game ended for %q, want %q", ev.GetGameEnded().GameId, gameID)
	}
	res, err := a.Game.GetGame(ctx, connect.NewRequest(&monarchv1.GetGameRequest{GameId: gameID}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Game.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED {
		t.Fatalf("status = %v", res.Msg.Game.Status)
	}

	// Maintenance off: queueing works again.
	if err := api.App.System.SetMaintenance(ctx, false, "", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	if err := join(c, 300, 0, false); err != nil {
		t.Fatalf("join after maintenance: %v", err)
	}
	if n, _ := api.App.Queue.Size(ctx, matchmaking.Pool{TC: tcSettings(300, 0), Rated: false}); n != 1 {
		t.Fatalf("queue size = %d", n)
	}
}

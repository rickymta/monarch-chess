package game_test

import (
	"context"
	"sync"
	"testing"
	"time"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/game"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/testenv"
)

func abandonTick(t *testing.T, w *game.AbandonWatcher) {
	t.Helper()
	if err := w.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
}

// waitOffline closes ws and waits (bounded) until the user has no connection.
func waitOffline(t *testing.T, api *testenv.API, p *testenv.Player, ws *testenv.WS) {
	t.Helper()
	ws.Close()
	deadline := time.Now().Add(5 * time.Second)
	for {
		on, err := realtime.Online(context.Background(), api.Env.Redis, p.ID)
		if err != nil {
			t.Fatal(err)
		}
		if !on {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("user still online after close")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func presence(online bool, color monarchv1.Color) func(*monarchv1.ServerEvent) bool {
	return func(e *monarchv1.ServerEvent) bool {
		p := e.GetOpponentPresence()
		return p != nil && p.Online == online && p.Color == color
	}
}

// startPlayed returns a game at ply 2 (white to move) with both sockets open.
func startPlayed(t *testing.T, api *testenv.API, tcl *monarchv1.TimeControl) (w, b *testenv.Player, id string, ww, bw *testenv.WS) {
	t.Helper()
	w, b, id = startGame(t, api, tcl, false)
	ww, bw = w.Dial(t), b.Dial(t)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	return
}

func assertAbandon(t *testing.T, p *testenv.Player, id string, result monarchv1.GameResult) {
	t.Helper()
	g := get(t, p, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Result != result ||
		g.Termination != monarchv1.Termination_TERMINATION_ABANDON {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
}

func TestAbandonForfeit(t *testing.T) {
	api, clk := start(t)
	w, b, id, ww, bw := startPlayed(t, api, tc(600, 0))
	wd := api.App.Abandon
	waitOffline(t, api, w, ww)
	abandonTick(t, wd)
	bw.WaitFor(t, presence(false, monarchv1.Color_COLOR_WHITE))
	clk.Advance(59 * time.Second)
	abandonTick(t, wd)
	if g := get(t, b, id).Game; g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
		t.Fatalf("status = %v", g.Status)
	}
	clk.Advance(time.Second)
	abandonTick(t, wd)
	assertAbandon(t, b, id, monarchv1.GameResult_GAME_RESULT_BLACK_WINS)
	bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil })
}

func TestReconnectCancelsForfeit(t *testing.T) {
	api, clk := start(t)
	w, b, id, ww, bw := startPlayed(t, api, tc(600, 0))
	wd := api.App.Abandon
	waitOffline(t, api, w, ww)
	abandonTick(t, wd)
	clk.Advance(30 * time.Second)
	_ = w.Dial(t)
	abandonTick(t, wd)
	bw.WaitFor(t, presence(true, monarchv1.Color_COLOR_WHITE))
	clk.Advance(40 * time.Second)
	abandonTick(t, wd)
	if g := get(t, b, id).Game; g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
		t.Fatalf("status = %v", g.Status)
	}
}

func TestSecondTabCloseKeepsOnline(t *testing.T) {
	api, _ := start(t)
	w, b, _ := startGame(t, api, tc(600, 0), false)
	bw := b.Dial(t)
	w1, _ := w.Dial(t), w.Dial(t)
	w1.Close()
	time.Sleep(200 * time.Millisecond) // let the server notice the close; the assertion below is on events
	abandonTick(t, api.App.Abandon)
	for _, e := range bw.Drain(500 * time.Millisecond) {
		if e.GetOpponentPresence() != nil {
			t.Fatalf("unexpected presence event %v", e.GetOpponentPresence())
		}
	}
}

func TestBothOfflineSideToMoveLoses(t *testing.T) {
	api, clk := start(t)
	w, b, id, ww, bw := startPlayed(t, api, tc(600, 0))
	wd := api.App.Abandon
	waitOffline(t, api, w, ww)
	waitOffline(t, api, b, bw)
	abandonTick(t, wd)
	clk.Advance(61 * time.Second)
	abandonTick(t, wd)
	// Ply 2: white is to move, so white loses.
	g := get(t, w, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS ||
		g.Termination != monarchv1.Termination_TERMINATION_ABANDON {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
}

func TestNoForfeitBeforeSecondPly(t *testing.T) {
	api, clk := start(t)
	w, _, id := startGame(t, api, tc(600, 0), false)
	wd := api.App.Abandon
	abandonTick(t, wd)
	clk.Advance(61 * time.Second)
	abandonTick(t, wd)
	if g := get(t, w, id).Game; g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
		t.Fatalf("status = %v", g.Status)
	}
}

func TestTimeoutBeatsAbandon(t *testing.T) {
	api, clk := start(t)
	w, b, id, ww, _ := startPlayed(t, api, tc(60, 0))
	wd := api.App.Abandon
	waitOffline(t, api, w, ww)
	abandonTick(t, wd)
	clk.Advance(61 * time.Second)
	abandonTick(t, wd)
	g := get(t, b, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Termination != monarchv1.Termination_TERMINATION_TIMEOUT {
		t.Fatalf("game = %v %v", g.Status, g.Termination)
	}
}

func TestPresenceEventsOnce(t *testing.T) {
	api, _ := start(t)
	w, _, _, ww, bw := startPlayed(t, api, tc(600, 0))
	waitOffline(t, api, w, ww)
	a2 := game.NewAbandonWatcher(api.App.Game, api.Env.Redis, 0)
	var wg sync.WaitGroup
	for _, wd := range []*game.AbandonWatcher{api.App.Abandon, a2} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			abandonTick(t, wd)
		}()
	}
	wg.Wait()
	n := 0
	for _, e := range bw.Drain(500 * time.Millisecond) {
		if p := e.GetOpponentPresence(); p != nil && !p.Online {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("offline events = %d, want 1", n)
	}
}

func TestOfflineBeforeSecondPlyWindowStartsAtPly2(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(600, 0), false)
	ww, bw := w.Dial(t), b.Dial(t)
	_ = bw
	wd := api.App.Abandon
	waitOffline(t, api, w, ww)
	abandonTick(t, wd)
	clk.Advance(20 * time.Second) // offline during ply 0-1, within the first-move timeout
	abandonTick(t, wd)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	abandonTick(t, wd) // first observation at ply 2 starts the window
	if g := get(t, w, id).Game; g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
		t.Fatalf("forfeited early: %v", g.Status)
	}
	clk.Advance(59 * time.Second)
	abandonTick(t, wd)
	if g := get(t, w, id).Game; g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
		t.Fatalf("forfeited before 60s: %v", g.Status)
	}
	clk.Advance(2 * time.Second)
	abandonTick(t, wd)
	assertAbandon(t, b, id, monarchv1.GameResult_GAME_RESULT_BLACK_WINS)
}

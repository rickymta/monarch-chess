package game_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/game"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func tick(t *testing.T, s *game.Sweeper) int {
	t.Helper()
	n, err := s.Tick(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func TestSweeperTimeout(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(60, 0), false)
	ww := w.Dial(t)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	clk.Advance(60 * time.Second)
	if n := tick(t, api.App.Sweeper); n != 1 {
		t.Fatalf("ended = %d", n)
	}
	g := get(t, w, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS ||
		g.Termination != monarchv1.Termination_TERMINATION_TIMEOUT || g.Clock.WhiteMs != 0 {
		t.Fatalf("game = %v %v %v clock %v", g.Status, g.Result, g.Termination, g.Clock)
	}
	ev := ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil }).GetGameEnded()
	if ev.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS || ev.Termination != monarchv1.Termination_TERMINATION_TIMEOUT {
		t.Fatalf("GameEnded = %v", ev)
	}
	if n := tick(t, api.App.Sweeper); n != 0 {
		t.Fatalf("second tick ended %d", n)
	}
}

func TestSweeperFirstMoveAbort(t *testing.T) {
	api, clk := start(t)
	w, b, id0 := startGame(t, api, tc(180, 0), true)
	w2, b2, id1 := startGame(t, api, tc(180, 0), true)
	mustMove(t, w2, id1, "e2e4", 0)
	clk.Advance(31 * time.Second)
	if n := tick(t, api.App.Sweeper); n != 2 {
		t.Fatalf("ended = %d", n)
	}
	for _, x := range []struct {
		p  *testenv.Player
		id string
	}{{w, id0}, {w2, id1}} {
		g := get(t, x.p, x.id).Game
		if g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED {
			t.Fatalf("status = %v", g.Status)
		}
	}
	for _, p := range []*testenv.Player{w, b, w2, b2} {
		if got := activeGameID(t, p); got != "" {
			t.Fatalf("active game = %q", got)
		}
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes`); n != 0 {
		t.Fatalf("rating_changes = %d", n)
	}
}

func TestSweeperWaitingRoomExpiry(t *testing.T) {
	api, clk := start(t)
	a := api.NewPlayer(t, "alice")
	g, err := create(t, a, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	clk.Advance(29 * time.Minute)
	if n := tick(t, api.App.Sweeper); n != 0 {
		t.Fatalf("early tick ended %d", n)
	}
	clk.Advance(time.Minute)
	if n := tick(t, api.App.Sweeper); n != 1 {
		t.Fatalf("ended = %d", n)
	}
	if got := get(t, a, g.Id).Game.Status; got != monarchv1.GameStatus_GAME_STATUS_ABORTED {
		t.Fatalf("status = %v", got)
	}
	if _, err := create(t, a, tc(180, 0), false, monarchv1.Color_COLOR_WHITE); err != nil {
		t.Fatalf("new room: %v", err)
	}
}

func TestSweeperIgnoresFuture(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	clk.Advance(179 * time.Second)
	if n := tick(t, api.App.Sweeper); n != 0 {
		t.Fatalf("ended = %d", n)
	}
	if got := get(t, w, id).Game.Status; got != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
		t.Fatalf("status = %v", got)
	}
}

func TestSweeperConcurrentTicks(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(60, 0), true)
	ww := w.Dial(t)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	clk.Advance(61 * time.Second)

	sweepers := []*game.Sweeper{game.NewSweeper(api.App.Game, 0), game.NewSweeper(api.App.Game, 0)}
	var (
		wg    sync.WaitGroup
		mu    sync.Mutex
		total int
	)
	for _, s := range sweepers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			n, err := s.Tick(context.Background())
			if err != nil {
				t.Error(err)
			}
			mu.Lock()
			total += n
			mu.Unlock()
		}()
	}
	wg.Wait()
	if total != 1 {
		t.Fatalf("ended = %d", total)
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes WHERE game_id = $1`, uuid.MustParse(id)); n != 2 {
		t.Fatalf("rating_changes = %d", n)
	}
	ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil })
	for _, ev := range ww.Drain(time.Second) {
		if ev.GetGameEnded() != nil {
			t.Fatal("second GameEnded received")
		}
	}
}

func TestLateFirstMoveAbortsGame(t *testing.T) {
	api, clk := start(t)
	w, _, id := startGame(t, api, tc(180, 0), false)
	clk.Advance(31 * time.Second)
	_, err := move(w, id, "e2e4", 0)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgFlagged)
	g := get(t, w, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED || len(g.Moves) != 0 {
		t.Fatalf("game = %v moves %d", g.Status, len(g.Moves))
	}
}

func TestActionsAfterFlagEndGame(t *testing.T) {
	for name, act := range map[string]func(w, b *testenv.Player, id string) error{
		"resign":    func(w, b *testenv.Player, id string) error { _, err := resign(b, id); return err },
		"offerdraw": func(w, b *testenv.Player, id string) error { return offerDraw(b, id) },
	} {
		t.Run(name, func(t *testing.T) {
			api, clk := start(t)
			w, b, id := startGame(t, api, tc(60, 0), false)
			mustMove(t, w, id, "e2e4", 0)
			mustMove(t, b, id, "e7e5", 1)
			clk.Advance(61 * time.Second) // white to move has flagged
			wantCode(t, act(w, b, id), connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
			g := get(t, w, id).Game
			if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Termination != monarchv1.Termination_TERMINATION_TIMEOUT ||
				g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS {
				t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
			}
		})
	}
}

func TestFlaggedCallerGetsFlaggedMessage(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(60, 0), false)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	clk.Advance(61 * time.Second)
	_, err := resign(w, id)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgFlagged)
	if got := get(t, w, id).Game.Termination; got != monarchv1.Termination_TERMINATION_TIMEOUT {
		t.Fatalf("termination = %v", got)
	}
}

func TestSweeperPoisonedGameBackoff(t *testing.T) {
	api, clk := start(t)
	var ids []string
	for i := 0; i < 11; i++ {
		w, b, id := startGame(t, api, tc(60, 0), false)
		mustMove(t, w, id, "e2e4", 0)
		mustMove(t, b, id, "e7e5", 1)
		ids = append(ids, id)
	}
	poisoned := ids[0]
	if _, err := api.Env.Pool.Exec(context.Background(), `UPDATE game_moves SET uci = 'zzzz' WHERE game_id = $1 AND ply = 0`, poisoned); err != nil {
		t.Fatal(err)
	}
	clk.Advance(61 * time.Second)
	n, err := api.App.Sweeper.Tick(context.Background())
	if err == nil {
		t.Fatal("expected the poisoned game to fail")
	}
	if n != 10 {
		t.Fatalf("ended = %d, want 10", n)
	}
	// Within the 2 s backoff the poisoned game is not retried.
	clk.Advance(time.Second)
	if n, err := api.App.Sweeper.Tick(context.Background()); err != nil || n != 0 {
		t.Fatalf("tick during backoff = %d, %v", n, err)
	}
	clk.Advance(time.Second)
	if _, err := api.App.Sweeper.Tick(context.Background()); err == nil {
		t.Fatal("poisoned game was not retried after the backoff")
	}
}

// A nil exclude list must not hide expired games (ANY(NULL) is NULL in SQL).
func TestListExpiredGameIDsNilExclude(t *testing.T) {
	api, clk := start(t)
	a := api.NewPlayer(t, "alice")
	g, err := create(t, a, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	clk.Advance(31 * time.Minute)
	ids, err := api.Env.Queries.ListExpiredGameIDs(context.Background(), store.ListExpiredGameIDsParams{
		Now: pgtype.Timestamptz{Time: clk.Now(), Valid: true}, Exclude: nil, PageLimit: 10,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 1 || uuid.UUID(ids[0].Bytes).String() != g.Id {
		t.Fatalf("ids = %v, want game %s", ids, g.Id)
	}
}

package game_test

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

var gameSeq atomic.Int64

// startGame seats two fresh players in an active game (white = creator).
func startGame(t *testing.T, api *testenv.API, tcl *monarchv1.TimeControl, rated bool) (white, black *testenv.Player, gameID string) {
	t.Helper()
	var opts []testenv.PlayerOption
	if rated {
		opts = append(opts, testenv.Verified())
	}
	n := gameSeq.Add(1)
	white = api.NewPlayer(t, fmt.Sprintf("white%d", n), opts...)
	black = api.NewPlayer(t, fmt.Sprintf("black%d", n), opts...)
	g, err := create(t, white, tcl, rated, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := join(black, g.Code); err != nil {
		t.Fatal(err)
	}
	return white, black, g.Id
}

func move(p *testenv.Player, gameID, uci string, ply uint32) (*monarchv1.Game, error) {
	res, err := p.Game.MakeMove(context.Background(), connect.NewRequest(&monarchv1.MakeMoveRequest{
		GameId: gameID, Uci: uci, ExpectedPly: ply,
	}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func mustMove(t *testing.T, p *testenv.Player, gameID, uci string, ply uint32) *monarchv1.Game {
	t.Helper()
	g, err := move(p, gameID, uci, ply)
	if err != nil {
		t.Fatalf("move %s: %v", uci, err)
	}
	return g
}

func foolsMate(t *testing.T, w, b *testenv.Player, id string) *monarchv1.Game {
	t.Helper()
	mustMove(t, w, id, "f2f3", 0)
	mustMove(t, b, id, "e7e5", 1)
	mustMove(t, w, id, "g2g4", 2)
	return mustMove(t, b, id, "d8h4", 3)
}

func count(t *testing.T, api *testenv.API, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := api.Env.Pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestFoolsMateCasual(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	ww, bw := w.Dial(t), b.Dial(t)

	g := foolsMate(t, w, b, id)
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS ||
		g.Termination != monarchv1.Termination_TERMINATION_CHECKMATE {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
	var last uint64
	for i := 0; i < 4; i++ {
		ev := ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetMoveMade() != nil })
		mm := ev.GetMoveMade()
		if mm.Version <= last || mm.GameId != id || mm.Move.Ply != uint32(i) {
			t.Fatalf("move %d: version %d (prev %d), ply %d", i, mm.Version, last, mm.Move.Ply)
		}
		last = mm.Version
	}
	ended := ww.Next(t).GetGameEnded()
	if ended == nil || ended.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS || ended.PointsAwarded != 10 || ended.Version <= last {
		t.Fatalf("GameEnded = %v", ended)
	}
	pc := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetPointsChanged() != nil }).GetPointsChanged()
	if pc.Delta != 10 {
		t.Fatalf("PointsChanged = %v", pc)
	}
	for _, p := range []*testenv.Player{w, b} {
		if got := activeGameID(t, p); got != "" {
			t.Fatalf("active game = %q", got)
		}
	}
	if n := count(t, api, `SELECT count(*) FROM ratings`); n != 0 {
		t.Fatalf("ratings rows = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE kind = 'finish' AND game_id = $1`, uuid.MustParse(id)); n != 1 {
		t.Fatalf("outbox rows = %d", n)
	}
}

func TestRatedGameUpdatesRatings(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), true)
	ww := w.Dial(t)
	foolsMate(t, w, b, id)

	rating := func(p *testenv.Player) (int32, int32) {
		rs, err := api.Env.Queries.ListUserRatings(context.Background(), pgtype.UUID{Bytes: p.ID, Valid: true})
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rs {
			if r.Category == "blitz" {
				return r.Rating, r.Games
			}
		}
		t.Fatal("no blitz rating")
		return 0, 0
	}
	if r, n := rating(b); r != 1220 || n != 1 {
		t.Fatalf("black rating = %d/%d", r, n)
	}
	if r, n := rating(w); r != 1180 || n != 1 {
		t.Fatalf("white rating = %d/%d", r, n)
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes WHERE game_id = $1`, uuid.MustParse(id)); n != 2 {
		t.Fatalf("rating_changes = %d", n)
	}
	ev := ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil }).GetGameEnded()
	if ev.BlackRatingDelta != 20 || ev.WhiteRatingDelta != -20 {
		t.Fatalf("deltas = %d / %d", ev.WhiteRatingDelta, ev.BlackRatingDelta)
	}
}

func TestMakeMoveGuards(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	x := api.NewPlayer(t, "xavier")

	_, err := move(x, id, "e2e4", 0)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgNotAPlayer)
	_, err = move(b, id, "e7e5", 0)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgNotYourTurn)
	_, err = move(w, id, "e2e4", 5)
	wantCode(t, err, connect.CodeAborted, apperr.MsgStalePosition)
	v := get(t, w, id).Game.Version
	_, err = move(w, id, "e2e5", 0)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgIllegalMove)
	if got := get(t, w, id).Game.Version; got != v {
		t.Fatalf("version changed %d -> %d", v, got)
	}
	if n := count(t, api, `SELECT count(*) FROM game_moves`); n != 0 {
		t.Fatalf("moves = %d", n)
	}
}

func TestClockDeduction(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(180, 2), false)
	ww := w.Dial(t)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	clk.Advance(1500 * time.Millisecond)
	mustMove(t, w, id, "g1f3", 2)

	var mm *monarchv1.MoveMade
	for i := 0; i < 3; i++ {
		mm = ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetMoveMade() != nil }).GetMoveMade()
	}
	if mm.Clock.WhiteMs != 180500 || mm.Clock.BlackMs != 180000 {
		t.Fatalf("clock = %v", mm.Clock)
	}
	g := get(t, w, id).Game
	if want := clk.Now().Add(180 * time.Second); !g.DeadlineAt.AsTime().Equal(want) {
		t.Fatalf("deadline = %v, want %v", g.DeadlineAt.AsTime(), want)
	}
	if !mm.ServerTime.AsTime().Equal(clk.Now()) {
		t.Fatalf("server_time = %v", mm.ServerTime.AsTime())
	}
}

func TestMoveAfterFlagRejected(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(60, 0), false)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	clk.Advance(61 * time.Second)
	_, err := move(w, id, "g1f3", 2)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgFlagged)

	g := get(t, w, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS ||
		g.Termination != monarchv1.Termination_TERMINATION_TIMEOUT {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
	if g.Clock.WhiteMs != 0 {
		t.Fatalf("white clock = %d", g.Clock.WhiteMs)
	}
	if len(g.Moves) != 2 {
		t.Fatalf("moves = %d", len(g.Moves))
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE kind = 'finish'`); n != 1 {
		t.Fatalf("outbox rows = %d", n)
	}
	if got := activeGameID(t, w); got != "" {
		t.Fatalf("active game = %q", got)
	}
}

func TestConcurrentMoves(t *testing.T) {
	api, _ := start(t)
	w, _, id := startGame(t, api, tc(180, 0), false)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i, uci := range []string{"e2e4", "d2d4"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = move(w, id, uci, 0)
		}()
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		switch {
		case err == nil:
			ok++
		case connect.CodeOf(err) == connect.CodeAborted || connect.CodeOf(err) == connect.CodeFailedPrecondition:
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if ok != 1 {
		t.Fatalf("successes = %d, errs = %v", ok, errs)
	}
	if n := count(t, api, `SELECT count(*) FROM game_moves WHERE game_id = $1`, uuid.MustParse(id)); n != 1 {
		t.Fatalf("moves = %d", n)
	}
}

package game_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/testenv"
)

// twentyPlies is a legal 20-ply opening that never repeats a position.
var twentyPlies = []string{
	"e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "d2d3", "f8c5", "b1c3", "d7d6",
	"c1g5", "h7h6", "g5h4", "c8g4", "e1g1", "e8g8", "h2h3", "g4h5", "a2a3", "a7a6",
}

func TestTwentyPliesAreLegalAndNonRepeating(t *testing.T) {
	b := chessrules.New()
	for i, u := range twentyPlies {
		a, err := b.Apply(u)
		if err != nil {
			t.Fatalf("ply %d %s: %v", i, u, err)
		}
		if a.Outcome != chessrules.None {
			t.Fatalf("ply %d %s ends the game: %v", i, u, a.Outcome)
		}
	}
	if len(twentyPlies) != 20 {
		t.Fatalf("len = %d", len(twentyPlies))
	}
}

func playPlies(t *testing.T, w, b *testenv.Player, id string, ucis []string) {
	t.Helper()
	for i, u := range ucis {
		p := w
		if i%2 == 1 {
			p = b
		}
		mustMove(t, p, id, u, uint32(i))
	}
}

func resign(p *testenv.Player, id string) (*monarchv1.Game, error) {
	res, err := p.Game.Resign(context.Background(), connect.NewRequest(&monarchv1.ResignRequest{GameId: id}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func offerDraw(p *testenv.Player, id string) error {
	_, err := p.Game.OfferDraw(context.Background(), connect.NewRequest(&monarchv1.OfferDrawRequest{GameId: id}))
	return err
}

func respondDraw(p *testenv.Player, id string, accept bool) (*monarchv1.Game, error) {
	res, err := p.Game.RespondDraw(context.Background(), connect.NewRequest(&monarchv1.RespondDrawRequest{GameId: id, Accept: accept}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func abort(p *testenv.Player, id string) (*monarchv1.Game, error) {
	res, err := p.Game.Abort(context.Background(), connect.NewRequest(&monarchv1.AbortRequest{GameId: id}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func points(t *testing.T, p *testenv.Player) int64 {
	t.Helper()
	res, err := p.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Me.Points
}

func TestResignAntiFarm(t *testing.T) {
	api, _ := start(t)

	// Resign at ply 4: no points.
	w, b, id := startGame(t, api, tc(180, 0), false)
	bw := b.Dial(t)
	before := points(t, b)
	playPlies(t, w, b, id, twentyPlies[:4])
	g, err := resign(w, id)
	if err != nil {
		t.Fatal(err)
	}
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Termination != monarchv1.Termination_TERMINATION_RESIGN ||
		g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
	ev := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil }).GetGameEnded()
	if ev.PointsAwarded != 0 {
		t.Fatalf("awarded = %d", ev.PointsAwarded)
	}
	if got := points(t, b); got != before {
		t.Fatalf("points %d -> %d", before, got)
	}

	// Resign after 20 plies: the winner earns 10.
	w2, b2, id2 := startGame(t, api, tc(180, 0), false)
	before2 := points(t, b2)
	playPlies(t, w2, b2, id2, twentyPlies)
	if _, err := resign(w2, id2); err != nil {
		t.Fatal(err)
	}
	if got := points(t, b2); got != before2+10 {
		t.Fatalf("points %d -> %d", before2, got)
	}
}

func TestResignTooEarly(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	mustMove(t, w, id, "e2e4", 0)
	_, err := resign(b, id)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgUseAbort)
	x := api.NewPlayer(t, "xavier")
	_, err = resign(x, id)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgNotAPlayer)
}

func TestDrawOfferDeclineAccept(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	ww, bw := w.Dial(t), b.Dial(t)
	mustMove(t, w, id, twentyPlies[0], 0)
	wantCode(t, offerDraw(b, id), connect.CodeFailedPrecondition, apperr.MsgUseAbort) // ply < 2
	mustMove(t, b, id, twentyPlies[1], 1)

	if err := offerDraw(w, id); err != nil {
		t.Fatal(err)
	}
	ev := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetDrawOffered() != nil }).GetDrawOffered()
	if ev.By != monarchv1.Color_COLOR_WHITE || ev.GameId != id {
		t.Fatalf("DrawOffered = %v", ev)
	}
	if got := get(t, b, id).Game.DrawOffer; got != monarchv1.Color_COLOR_WHITE {
		t.Fatalf("draw_offer = %v", got)
	}
	wantCode(t, offerDraw(w, id), connect.CodeFailedPrecondition, apperr.MsgDrawAlreadyOffered)
	_, err := respondDraw(w, id, true)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgNoDrawOffer)

	if _, err := respondDraw(b, id, false); err != nil {
		t.Fatal(err)
	}
	dec := ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetDrawDeclined() != nil }).GetDrawDeclined()
	if dec.By != monarchv1.Color_COLOR_BLACK {
		t.Fatalf("DrawDeclined = %v", dec)
	}
	if got := get(t, b, id).Game.DrawOffer; got != monarchv1.Color_COLOR_UNSPECIFIED {
		t.Fatalf("draw_offer = %v", got)
	}

	if err := offerDraw(w, id); err != nil {
		t.Fatal(err)
	}
	g, err := respondDraw(b, id, true)
	if err != nil {
		t.Fatal(err)
	}
	if g.Result != monarchv1.GameResult_GAME_RESULT_DRAW || g.Termination != monarchv1.Termination_TERMINATION_AGREEMENT {
		t.Fatalf("game = %v %v", g.Result, g.Termination)
	}
	if points(t, w) != points(t, b) {
		t.Fatal("draw must not award points")
	}
	ended := ww.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil }).GetGameEnded()
	if ended.PointsAwarded != 0 {
		t.Fatalf("awarded = %d", ended.PointsAwarded)
	}
}

func TestDrawOfferExpiresOnOpponentMove(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	playPlies(t, w, b, id, twentyPlies[:3]) // black to move
	if err := offerDraw(w, id); err != nil {
		t.Fatal(err)
	}
	mustMove(t, b, id, twentyPlies[3], 3)
	if got := get(t, b, id).Game.DrawOffer; got != monarchv1.Color_COLOR_UNSPECIFIED {
		t.Fatalf("draw_offer = %v", got)
	}
	_, err := respondDraw(b, id, true)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgNoDrawOffer)
}

func TestMutualOfferIsAgreement(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	playPlies(t, w, b, id, twentyPlies[:4])
	if err := offerDraw(w, id); err != nil {
		t.Fatal(err)
	}
	if err := offerDraw(b, id); err != nil {
		t.Fatal(err)
	}
	g := get(t, w, id).Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED || g.Result != monarchv1.GameResult_GAME_RESULT_DRAW ||
		g.Termination != monarchv1.Termination_TERMINATION_AGREEMENT {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
}

func TestAbortRules(t *testing.T) {
	api, _ := start(t)

	// White aborts at ply 0 (rated game): no rating change.
	w, b, id := startGame(t, api, tc(180, 0), true)
	g, err := abort(w, id)
	if err != nil {
		t.Fatal(err)
	}
	if g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED {
		t.Fatalf("status = %v", g.Status)
	}
	if n := count(t, api, `SELECT count(*) FROM ratings`); n != 0 {
		t.Fatalf("ratings = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes`); n != 0 {
		t.Fatalf("rating_changes = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE game_id = $1`, uuid.MustParse(id)); n != 0 {
		t.Fatalf("outbox = %d", n)
	}
	for _, p := range []*testenv.Player{w, b} {
		if got := activeGameID(t, p); got != "" {
			t.Fatalf("active game = %q", got)
		}
	}
	_, err = abort(w, id)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	if _, err := create(t, w, tc(180, 0), false, monarchv1.Color_COLOR_WHITE); err != nil {
		t.Fatalf("new room after abort: %v", err)
	}

	// Black aborts at ply 1; white cannot abort at ply 1.
	w2, b2, id2 := startGame(t, api, tc(180, 0), false)
	mustMove(t, w2, id2, "e2e4", 0)
	_, err = abort(w2, id2)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgCannotAbort)
	g, err = abort(b2, id2)
	if err != nil || g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED {
		t.Fatalf("black abort: %v %v", g, err)
	}

	// Waiting room: only the creator.
	c := api.NewPlayer(t, "creator")
	other := api.NewPlayer(t, "other")
	room, err := create(t, c, tc(180, 0), false, monarchv1.Color_COLOR_UNSPECIFIED)
	if err != nil {
		t.Fatal(err)
	}
	_, err = abort(other, room.Id)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgNotAPlayer)
	g, err = abort(c, room.Id)
	if err != nil || g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED {
		t.Fatalf("room abort: %v %v", g, err)
	}
	if got := activeGameID(t, c); got != "" {
		t.Fatalf("active game = %q", got)
	}
}

// holdGameLock keeps FOR NO KEY UPDATE on the games row until the test ends.
func holdGameLock(t *testing.T, api *testenv.API, id string) {
	t.Helper()
	ctx := context.Background()
	tx, err := api.Env.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	if _, err := tx.Exec(ctx, `SELECT 1 FROM games WHERE id = $1 FOR NO KEY UPDATE`, id); err != nil {
		t.Fatal(err)
	}
}

func TestNonPlayerCannotLockGame(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	playPlies(t, w, b, id, twentyPlies[:2])
	outsider := api.NewPlayer(t, "outsider")
	holdGameLock(t, api, id)

	done := make(chan error, 1)
	go func() { _, err := resign(outsider, id); done <- err }()
	select {
	case err := <-done:
		if connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Fatalf("err = %v, want PermissionDenied", err)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("non-player request blocked on the games row lock")
	}
}

func TestNonPlayerOnExpiredGameDoesNotEnd(t *testing.T) {
	api, clk := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	playPlies(t, w, b, id, twentyPlies[:2])
	outsider := api.NewPlayer(t, "outsider")
	clk.Advance(time.Hour)

	_, err := move(outsider, id, "e2e4", 2)
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("err = %v, want PermissionDenied", err)
	}
	if n := count(t, api, `SELECT count(*) FROM games WHERE id = $1 AND status = 'active'`, id); n != 1 {
		t.Fatal("a non-player's request ended the expired game")
	}
}

func TestGameRateRules(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t), testenv.WithRateLimit())
	p := api.NewPlayer(t, "limited")
	var last error
	for i := 0; i < 11; i++ {
		_, last = resign(p, uuid.NewString())
		if i < 10 && connect.CodeOf(last) == connect.CodeResourceExhausted {
			t.Fatalf("call %d already rate limited", i+1)
		}
	}
	if connect.CodeOf(last) != connect.CodeResourceExhausted {
		t.Fatalf("11th Resign err = %v, want ResourceExhausted", last)
	}
}

// Resign must stay a loss for the resigner even when the opponent has only a
// king (the insufficient-material draw exception is for timeout/abandon only).
func TestResignWithBareKingOpponentIsLoss(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	playPlies(t, w, b, id, twentyPlies[:2])
	// Position: black has only a king; resign does not read the FEN, so seeding
	// it is enough to model the situation.
	if _, err := api.Env.Pool.Exec(context.Background(),
		`UPDATE games SET fen = '4k3/8/8/8/8/8/8/3QK3 w - - 0 40' WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	g, err := resign(w, id)
	if err != nil {
		t.Fatal(err)
	}
	if g.Result != monarchv1.GameResult_GAME_RESULT_BLACK_WINS || g.Termination != monarchv1.Termination_TERMINATION_RESIGN {
		t.Fatalf("result = %v termination = %v, want black win by resign", g.Result, g.Termination)
	}
}

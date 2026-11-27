package game_test

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	pts "monarch/backend/internal/points"
	"monarch/backend/internal/testenv"
)

func annulGame(p *testenv.Player, id, reason string) (*monarchv1.Game, error) {
	res, err := p.Staff.Game.AnnulGame(context.Background(), connect.NewRequest(&monarchv1.AnnulGameRequest{GameId: id, Reason: reason}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func progTick(t *testing.T, api *testenv.API) {
	t.Helper()
	if _, err := api.App.Progression.Tick(context.Background()); err != nil {
		t.Fatalf("progression tick: %v", err)
	}
}

func userInt(t *testing.T, api *testenv.API, col string, id uuid.UUID) int {
	t.Helper()
	return count(t, api, `SELECT `+col+` FROM users WHERE id = $1`, id)
}

func blitzRating(t *testing.T, api *testenv.API, id uuid.UUID) (rating, games int) {
	t.Helper()
	if err := api.Env.Pool.QueryRow(context.Background(),
		`SELECT rating, games FROM ratings WHERE user_id = $1 AND category = 'blitz'`, id).Scan(&rating, &games); err != nil {
		t.Fatal(err)
	}
	return rating, games
}

func TestAnnulRatedWin(t *testing.T) {
	api, clk := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), true)
	foolsMate(t, w, b, id) // black wins
	progTick(t, api)       // XP and rank applied, so the annul worker has work to reverse
	wr, wg := blitzRating(t, api, w.ID)
	br, bg := blitzRating(t, api, b.ID)
	if wr >= 1200 || br <= 1200 || wg != 1 || bg != 1 {
		t.Fatalf("precondition: white %d/%d black %d/%d", wr, wg, br, bg)
	}
	if userInt(t, api, "points", b.ID) != 10 || userInt(t, api, "xp", b.ID) == 0 {
		t.Fatal("precondition: winner has no points or xp")
	}

	bws := b.Dial(t)
	verBefore := count(t, api, `SELECT version FROM games WHERE id = $1::uuid`, id)
	g, err := annulGame(mod, id, "engine assisted")
	if err != nil {
		t.Fatal(err)
	}
	if g.Termination != monarchv1.Termination_TERMINATION_ANNULLED || g.Result != monarchv1.GameResult_GAME_RESULT_UNSPECIFIED ||
		g.Status != monarchv1.GameStatus_GAME_STATUS_FINISHED {
		t.Fatalf("game = %v %v %v", g.Status, g.Result, g.Termination)
	}
	if r, n := blitzRating(t, api, w.ID); r != 1200 || n != 0 {
		t.Fatalf("white rating = %d/%d", r, n)
	}
	if r, n := blitzRating(t, api, b.ID); r != 1200 || n != 0 {
		t.Fatalf("black rating = %d/%d", r, n)
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes WHERE game_id = $1::uuid AND annulled_at IS NOT NULL`, id); n != 2 {
		t.Fatalf("annulled rating_changes = %d", n)
	}
	if n := userInt(t, api, "points", b.ID); n != 0 {
		t.Fatalf("winner points = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM point_transactions WHERE reason = 'annul' AND delta = -10 AND ref = $1 AND created_by = $2 AND user_id = $3`,
		id, mod.ID, b.ID); n != 1 {
		t.Fatalf("annul transactions = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM point_transactions WHERE reason = 'annul' AND user_id = $1`, w.ID); n != 0 {
		t.Fatal("loser was charged")
	}
	var result *string
	var term string
	if err := api.Env.Pool.QueryRow(context.Background(), `SELECT result, termination, version FROM games WHERE id = $1::uuid`, id).Scan(&result, &term, new(int)); err != nil {
		t.Fatal(err)
	}
	if result != nil || term != "annulled" {
		t.Fatalf("games row = %v %q", result, term)
	}
	if v := count(t, api, `SELECT version FROM games WHERE id = $1::uuid`, id); v != verBefore+1 {
		t.Fatalf("version = %d, want %d", v, verBefore+1)
	}
	pc := bws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetPointsChanged() != nil }).GetPointsChanged()
	if pc.Delta != -10 || pc.Balance != 0 || pc.Reason != pts.ReasonAnnul {
		t.Fatalf("PointsChanged = %v", pc)
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE game_id = $1::uuid AND kind = 'annul' AND processed_at IS NULL`, id); n != 1 {
		t.Fatalf("annul outbox = %d", n)
	}

	var beforeJSON, afterJSON []byte
	var reason, tgt string
	if err := api.Env.Pool.QueryRow(context.Background(),
		`SELECT reason, target_id, before, after FROM admin_audit_log WHERE action = 'game.annul'`).Scan(&reason, &tgt, &beforeJSON, &afterJSON); err != nil {
		t.Fatal(err)
	}
	if reason != "engine assisted" || tgt != id {
		t.Fatalf("audit = %q %q", reason, tgt)
	}
	var bs struct {
		Result         string           `json:"result"`
		Termination    string           `json:"termination"`
		RatingDeltas   map[string]int32 `json:"rating_deltas"`
		PointsRefunded map[string]int64 `json:"points_refunded"`
	}
	if err := json.Unmarshal(beforeJSON, &bs); err != nil {
		t.Fatal(err)
	}
	if bs.Result != "0-1" || bs.Termination != "checkmate" || len(bs.RatingDeltas) != 2 || bs.PointsRefunded[b.ID.String()] != 10 {
		t.Fatalf("audit before = %s", beforeJSON)
	}
	var as struct {
		Termination string `json:"termination"`
	}
	if err := json.Unmarshal(afterJSON, &as); err != nil || as.Termination != "annulled" {
		t.Fatalf("audit after = %s (%v)", afterJSON, err)
	}

	// The worker reverses XP and rank points.
	clk.Advance(time.Minute)
	progTick(t, api)
	for _, p := range []*testenv.Player{w, b} {
		if n := userInt(t, api, "xp", p.ID); n != 0 {
			t.Fatalf("xp = %d", n)
		}
	}
	if n := count(t, api, `SELECT count(*) FROM xp_awards WHERE game_id = $1::uuid AND annulled_at IS NOT NULL`, id); n != 2 {
		t.Fatalf("annulled xp_awards = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM rank_changes WHERE game_id = $1::uuid AND annulled_at IS NOT NULL`, id); n != 2 {
		t.Fatalf("annulled rank_changes = %d", n)
	}
}

// An Elo reset after the game ended wins over the annul: that player's rating
// is not touched again, the other player (not reset) still gets the Elo back,
// and points and the outbox row behave as usual.
func TestAnnulAfterResetRating(t *testing.T) {
	api, clk := start(t)
	mod := staff(t, api, "Modx", "moderator")
	adm := staff(t, api, "Admx", "admin")
	w, b, id := startGame(t, api, tc(180, 0), true)
	foolsMate(t, w, b, id) // black wins
	wr, _ := blitzRating(t, api, w.ID)
	br, _ := blitzRating(t, api, b.ID)
	if wr >= 1200 || br <= 1200 {
		t.Fatalf("precondition: white %d black %d", wr, br)
	}

	clk.Advance(time.Minute)
	if _, err := adm.Staff.User.ResetRating(context.Background(), connect.NewRequest(&monarchv1.ResetRatingRequest{
		UserId: w.ID.String(), Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Reason: "reset white",
	})); err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Minute)
	if _, err := annulGame(mod, id, "late"); err != nil {
		t.Fatal(err)
	}
	if r, n := blitzRating(t, api, w.ID); r != 1200 || n != 0 {
		t.Fatalf("white (reset) rating = %d/%d, want 1200/0 untouched", r, n)
	}
	if r, n := blitzRating(t, api, b.ID); r != 1200 || n != 0 {
		t.Fatalf("black (not reset) rating = %d/%d, want 1200/0", r, n)
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes WHERE game_id = $1::uuid AND annulled_at IS NOT NULL`, id); n != 2 {
		t.Fatalf("annulled rating_changes = %d, want both", n)
	}
	if n := userInt(t, api, "points", b.ID); n != 0 {
		t.Fatalf("winner points = %d, want refunded", n)
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE game_id = $1::uuid AND kind = 'annul'`, id); n != 1 {
		t.Fatalf("annul outbox = %d", n)
	}
	var beforeJSON []byte
	if err := api.Env.Pool.QueryRow(context.Background(), `SELECT before FROM admin_audit_log WHERE action = 'game.annul'`).Scan(&beforeJSON); err != nil {
		t.Fatal(err)
	}
	var bs struct {
		RatingDeltas    map[string]int32 `json:"rating_deltas"`
		RatingNotRevert map[string]int32 `json:"rating_not_reverted"`
	}
	if err := json.Unmarshal(beforeJSON, &bs); err != nil {
		t.Fatal(err)
	}
	if len(bs.RatingDeltas) != 1 || bs.RatingDeltas[b.ID.String()] == 0 || len(bs.RatingNotRevert) != 1 || bs.RatingNotRevert[w.ID.String()] == 0 {
		t.Fatalf("audit before = %s", beforeJSON)
	}
}

// A game finished after a reset is not superseded: annulling it reverts normally.
func TestAnnulGameAfterResetStillReverts(t *testing.T) {
	api, clk := start(t)
	mod := staff(t, api, "Modx", "moderator")
	adm := staff(t, api, "Admx", "admin")
	w, b, id := startGame(t, api, tc(180, 0), true)
	foolsMate(t, w, b, id)
	clk.Advance(time.Minute)
	for _, p := range []*testenv.Player{w, b} {
		if _, err := adm.Staff.User.ResetRating(context.Background(), connect.NewRequest(&monarchv1.ResetRatingRequest{
			UserId: p.ID.String(), Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Reason: "reset",
		})); err != nil {
			t.Fatal(err)
		}
	}
	// A second rated game between the same players, after the reset.
	id2, _ := pairMate(t, w, b, tc(180, 0))
	if r, n := blitzRating(t, api, b.ID); r <= 1200 || n != 1 {
		t.Fatalf("precondition: winner rating %d/%d", r, n)
	}
	if _, err := annulGame(mod, id2, "later game"); err != nil {
		t.Fatal(err)
	}
	for _, p := range []*testenv.Player{w, b} {
		if r, n := blitzRating(t, api, p.ID); r != 1200 || n != 0 {
			t.Fatalf("rating = %d/%d, want reverted to 1200/0", r, n)
		}
	}
	// The first game was counted in the old rating: annulling it changes nothing.
	if _, err := annulGame(mod, id, "first game"); err != nil {
		t.Fatal(err)
	}
	for _, p := range []*testenv.Player{w, b} {
		if r, n := blitzRating(t, api, p.ID); r != 1200 || n != 0 {
			t.Fatalf("rating after annulling the superseded game = %d/%d, want 1200/0", r, n)
		}
	}
}

func TestAnnulTwiceFails(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), true)
	foolsMate(t, w, b, id)
	if _, err := annulGame(mod, id, "first"); err != nil {
		t.Fatal(err)
	}
	bal := userInt(t, api, "points", b.ID)
	audits := count(t, api, `SELECT count(*) FROM admin_audit_log`)
	_, err := annulGame(mod, id, "second")
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgCannotAnnul)
	if userInt(t, api, "points", b.ID) != bal || count(t, api, `SELECT count(*) FROM admin_audit_log`) != audits ||
		count(t, api, `SELECT count(*) FROM point_transactions WHERE reason = 'annul'`) != 1 {
		t.Fatal("second annul changed state")
	}
	_, err = annulGame(mod, uuid.NewString(), "missing")
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
}

func TestAnnulActiveFails(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	_, _, id := startGame(t, api, tc(180, 0), true)
	_, err := annulGame(mod, id, "too early")
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgCannotAnnul)
	if n := count(t, api, `SELECT count(*) FROM admin_audit_log WHERE action = 'game.annul'`); n != 0 {
		t.Fatalf("audit rows = %d", n)
	}
}

func TestAnnulNegativeBalance(t *testing.T) {
	api, clk := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), true)
	foolsMate(t, w, b, id)
	// The winner spends everything they won.
	if _, err := pts.Apply(context.Background(), api.Env.Queries, pts.Entry{
		UserID: b.ID, Delta: -10, Reason: pts.ReasonPurchase, Now: clk.Now(),
	}); err != nil {
		t.Fatal(err)
	}
	if n := userInt(t, api, "points", b.ID); n != 0 {
		t.Fatalf("precondition: points = %d", n)
	}
	if _, err := annulGame(mod, id, "late discovery"); err != nil {
		t.Fatal(err)
	}
	if n := userInt(t, api, "points", b.ID); n != -10 {
		t.Fatalf("points after annul = %d, want -10", n)
	}
}

func TestAnnulFreesPairQuota(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w := api.NewPlayer(t, "quotaw", testenv.Verified())
	b := api.NewPlayer(t, "quotab", testenv.Verified())
	var first string
	for i := 1; i <= 3; i++ {
		gid, _ := pairMate(t, w, b, tc(180, 0))
		if i == 1 {
			first = gid
		}
	}
	gid, ev := pairMate(t, w, b, tc(180, 0))
	if ev.WhiteRatingDelta != 0 || ratingChanges(t, api, gid) != 0 {
		t.Fatal("precondition: 4th game must not earn Elo")
	}
	if _, err := annulGame(mod, first, "farming"); err != nil {
		t.Fatal(err)
	}
	gid, ev = pairMate(t, w, b, tc(180, 0))
	if ev.WhiteRatingDelta == 0 || ev.BlackRatingDelta == 0 || ratingChanges(t, api, gid) != 2 {
		t.Fatalf("5th game: deltas %d/%d changes %d, want Elo counted", ev.WhiteRatingDelta, ev.BlackRatingDelta, ratingChanges(t, api, gid))
	}
}

func TestAnnulCasual(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), false)
	foolsMate(t, w, b, id)
	if n := userInt(t, api, "points", b.ID); n != 10 {
		t.Fatalf("precondition: points = %d", n)
	}
	if _, err := annulGame(mod, id, "casual"); err != nil {
		t.Fatal(err)
	}
	if n := userInt(t, api, "points", b.ID); n != 0 {
		t.Fatalf("points = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM ratings`); n != 0 {
		t.Fatalf("ratings rows = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM admin_audit_log WHERE action = 'game.annul'`); n != 1 {
		t.Fatalf("audit rows = %d", n)
	}
}

// Annul racing the progression worker on the same game must neither deadlock
// nor leave XP behind, and must refund exactly once.
func TestAnnulConcurrentWithFinishWorker(t *testing.T) {
	api, clk := start(t)
	mod := staff(t, api, "Modx", "moderator")
	var users []uuid.UUID
	var ids []string
	for i := 0; i < 20; i++ {
		w, b, id := startGame(t, api, tc(180, 0), true)
		foolsMate(t, w, b, id)
		users = append(users, w.ID, b.ID)
		ids = append(ids, id)
		var wg sync.WaitGroup
		var annulErr, tickErr error
		wg.Add(2)
		go func() { defer wg.Done(); _, annulErr = annulGame(mod, id, "race") }()
		go func() { defer wg.Done(); _, tickErr = api.App.Progression.Tick(context.Background()) }()
		wg.Wait()
		if annulErr != nil {
			t.Fatalf("game %d annul: %v", i, annulErr)
		}
		if tickErr != nil {
			t.Fatalf("game %d tick: %v", i, tickErr)
		}
	}
	// Deferred annul rows become due after notReadyDelay.
	for i := 0; i < 3; i++ {
		clk.Advance(10 * time.Second)
		progTick(t, api)
	}
	for _, u := range users {
		if n := userInt(t, api, "xp", u); n != 0 {
			t.Fatalf("user %s xp = %d", u, n)
		}
		if n := userInt(t, api, "points", u); n != 0 {
			t.Fatalf("user %s points = %d", u, n)
		}
		if r, g := blitzRating(t, api, u); r != 1200 || g != 0 {
			t.Fatalf("user %s rating = %d/%d", u, r, g)
		}
	}
	for _, id := range ids {
		if n := count(t, api, `SELECT count(*) FROM point_transactions WHERE reason = 'annul' AND ref = $1`, id); n > 1 {
			t.Fatalf("game %s refunded %d times", id, n)
		}
		if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE game_id = $1::uuid AND processed_at IS NULL`, id); n != 0 {
			t.Fatalf("game %s outbox rows left: %d", id, n)
		}
	}
	if n := count(t, api, `SELECT count(*) FROM xp_awards WHERE annulled_at IS NULL`); n != 0 {
		t.Fatalf("live xp_awards = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM rank_changes WHERE annulled_at IS NULL`); n != 0 {
		t.Fatalf("live rank_changes = %d", n)
	}
}

// A 'finish' row processed after Annul committed must not award anything.
func TestAnnulBeforeLateFinishRow(t *testing.T) {
	api, clk := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), true)
	foolsMate(t, w, b, id)
	ww, bw := w.Dial(t), b.Dial(t)
	clk.Advance(time.Minute) // annul row is due later than the finish row
	if _, err := annulGame(mod, id, "before worker"); err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Minute)
	progTick(t, api) // lists finish first, then annul
	progTick(t, api)
	for _, tbl := range []string{"xp_awards", "rank_changes"} {
		if n := count(t, api, `SELECT count(*) FROM `+tbl+` WHERE game_id = $1::uuid`, id); n != 0 {
			t.Fatalf("%s rows = %d, want 0", tbl, n)
		}
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox WHERE game_id = $1::uuid AND processed_at IS NULL`, id); n != 0 {
		t.Fatalf("unprocessed outbox rows = %d", n)
	}
	for _, p := range []*testenv.Player{w, b} {
		if n := userInt(t, api, "xp", p.ID); n != 0 {
			t.Fatalf("xp = %d", n)
		}
	}
	for _, ws := range []*testenv.WS{ww, bw} {
		for _, e := range ws.Drain(300 * time.Millisecond) {
			if e.GetProgressionUpdated() != nil {
				t.Fatalf("phantom ProgressionUpdated: %v", e)
			}
		}
	}
}

// A soft-deleted player shows up as "Tài khoản đã xoá" in their old games.
func TestDeletedPlayerNameMasked(t *testing.T) {
	api, _ := start(t)
	w, b, id := startGame(t, api, tc(180, 0), false)
	foolsMate(t, w, b, id)
	if _, err := api.Env.Pool.Exec(context.Background(), `UPDATE users SET deleted_at = now() WHERE id = $1`, w.ID); err != nil {
		t.Fatal(err)
	}
	res, err := b.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: id}))
	if err != nil {
		t.Fatal(err)
	}
	g := res.Msg.Game
	if g.White.DisplayName != account.DeletedName || g.White.Id != w.ID.String() || !g.White.Deleted || g.White.Role != monarchv1.Role_ROLE_PLAYER {
		t.Fatalf("white = %v", g.White)
	}
	if g.Black.DisplayName == account.DeletedName || g.Black.Deleted {
		t.Fatal("live player must keep their name")
	}
}

// Staff keep seeing the real name of a soft-deleted player in game views.
func TestStaffSeesDeletedPlayerName(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), false)
	foolsMate(t, w, b, id)
	if _, err := api.Env.Pool.Exec(context.Background(), `UPDATE users SET deleted_at = now() WHERE id = $1`, w.ID); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	got, err := mod.Staff.Game.GetGame(ctx, connect.NewRequest(&monarchv1.AdminGameServiceGetGameRequest{GameId: id}))
	if err != nil {
		t.Fatal(err)
	}
	if n := got.Msg.Game.White.DisplayName; n == account.DeletedName || n == "" || !got.Msg.Game.White.Deleted {
		t.Fatalf("GetGame white = %v, want the real name with deleted=true", got.Msg.Game.White)
	}
	if got.Msg.Game.Black.Deleted {
		t.Fatal("a live player must not be flagged deleted")
	}
	list := listGames(t, mod, &monarchv1.ListGamesRequest{UserId: w.ID.String()})
	if len(list.Games) != 1 || list.Games[0].White.DisplayName == account.DeletedName {
		t.Fatalf("ListGames = %v", list.Games)
	}
	g, err := annulGame(mod, id, "check")
	if err != nil {
		t.Fatal(err)
	}
	if g.White.DisplayName == account.DeletedName {
		t.Fatal("AnnulGame response masked the name")
	}
	// Players still see the placeholder.
	pg, err := b.Game.GetGame(ctx, connect.NewRequest(&monarchv1.GetGameRequest{GameId: id}))
	if err != nil || pg.Msg.Game.White.DisplayName != account.DeletedName {
		t.Fatalf("player view = %v %v", pg, err)
	}
}

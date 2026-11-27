package progression_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/testenv"
)

// annulGame queues an 'annul' outbox row for the game, as the admin RPC will.
func (f *fixture) annulGame(t *testing.T, gameID string) {
	t.Helper()
	f.exec(t, `INSERT INTO progression_outbox (game_id, kind, created_at, next_attempt_at) VALUES ($1, 'annul', $2, $2)`, gameID, f.clk.Now())
}

func (f *fixture) xpOf(t *testing.T, p *testenv.Player) int {
	t.Helper()
	return f.count(t, `SELECT xp FROM users WHERE id = $1`, p.ID)
}

func (f *fixture) boardItem(t *testing.T) string {
	t.Helper()
	var item string
	if err := f.api.Env.Pool.QueryRow(context.Background(),
		`SELECT id FROM catalog_items WHERE kind = 'boards' AND NOT is_default ORDER BY id LIMIT 1`).Scan(&item); err != nil {
		t.Fatal(err)
	}
	f.exec(t, `UPDATE catalog_items SET reward_only = true WHERE id = $1`, item)
	return item
}

// levelScenario plays one casual game where black (b) crosses into level 2 and
// receives item as the level-2 reward. It returns after the finish was processed.
func levelScenario(t *testing.T) (f *fixture, w, b *testenv.Player, item, gameID string) {
	t.Helper()
	f = start(t)
	w, b = f.players(t, false)
	f.exec(t, `UPDATE users SET xp = 80 WHERE id = ANY($1)`, []any{w.ID, b.ID})
	item = f.boardItem(t)
	f.setting(t, "level_rewards", fmt.Sprintf(`[{"level": 2, "item_id": %q}]`, item))
	gameID = playMate(t, w, b, false)
	f.tick(t)
	return
}

func owned(t *testing.T, f *fixture, p *testenv.Player, item string) int {
	t.Helper()
	return f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1 AND item_id = $2 AND revoked_at IS NULL`, p.ID, item)
}

func TestAnnulReversesXPAndLevel(t *testing.T) {
	f, w, b, item, id := levelScenario(t)
	if got := f.xpOf(t, b); got != 110 {
		t.Fatalf("b xp before annul = %d", got)
	}
	if _, err := b.Account.SetLoadout(context.Background(), connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{Board: item}})); err != nil {
		t.Fatal(err)
	}
	bw := b.Dial(t)

	f.annulGame(t, id)
	if n := f.tick(t); n != 1 {
		t.Fatalf("Tick = %d", n)
	}
	if got := f.xpOf(t, b); got != 80 {
		t.Fatalf("b xp = %d, want 80", got)
	}
	if got := f.xpOf(t, w); got != 80 {
		t.Fatalf("w xp = %d, want 80", got)
	}
	if pr := me(t, b).Progress; pr.Level != 1 {
		t.Fatalf("level = %d", pr.Level)
	}
	if n := owned(t, f, b, item); n != 0 {
		t.Fatalf("item still granted: %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM users WHERE id = $1 AND loadout_board IS NULL`, b.ID); n != 1 {
		t.Fatal("loadout not reset")
	}
	if n := f.count(t, `SELECT count(*) FROM xp_awards WHERE game_id = $1 AND annulled_at IS NOT NULL`, id); n != 2 {
		t.Fatalf("annulled awards = %d", n)
	}
	pu := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetProgressionUpdated().GetXpGained() < 0 }).GetProgressionUpdated()
	if pu.XpGained != -30 || pu.Level != 1 || pu.GameId != id || len(pu.RevokedItemIds) != 1 || pu.RevokedItemIds[0] != item {
		t.Fatalf("ProgressionUpdated = %v", pu)
	}
	rr := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetRewardRevoked() != nil }).GetRewardRevoked()
	if rr.ItemId != item || rr.SourceRef != "level:2" {
		t.Fatalf("RewardRevoked = %v", rr)
	}
}

func (f *fixture) rankRow(t *testing.T, p *testenv.Player) (points, peak, start, games int) {
	t.Helper()
	if err := f.api.Env.Pool.QueryRow(context.Background(),
		`SELECT points, peak_points, start_points, games FROM season_ranks WHERE season_id = '2026-11' AND user_id = $1 AND category = 'blitz'`, p.ID).Scan(&points, &peak, &start, &games); err != nil {
		t.Fatal(err)
	}
	return
}

func TestAnnulReversesRankAndPeak(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	g1 := playMate(t, w, b, true)
	g2 := playMate(t, w, b, true)
	f.tick(t)
	if p, pk, _, g := f.rankRow(t, b); p != 40 || pk != 40 || g != 2 {
		t.Fatalf("before: points=%d peak=%d games=%d", p, pk, g)
	}
	bw := b.Dial(t)

	f.annulGame(t, g2)
	f.tick(t)
	if p, pk, _, g := f.rankRow(t, b); p != 20 || pk != 20 || g != 1 {
		t.Fatalf("after g2: points=%d peak=%d games=%d", p, pk, g)
	}
	pu := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetProgressionUpdated().GetRankDelta() < 0 }).GetProgressionUpdated()
	if pu.RankDelta != -20 || pu.RankPoints != 20 || pu.Category != monarchv1.RatingCategory_RATING_CATEGORY_BLITZ {
		t.Fatalf("ProgressionUpdated = %v", pu)
	}

	f.annulGame(t, g1)
	f.tick(t)
	if p, pk, st, g := f.rankRow(t, b); p != 0 || pk != st || g != 0 {
		t.Fatalf("after g1: points=%d peak=%d start=%d games=%d", p, pk, st, g)
	}
	if p, _, _, g := f.rankRow(t, w); p != 0 || g != 0 {
		t.Fatalf("w: points=%d games=%d", p, g)
	}
}

func TestAnnulInClosedSeasonRevokesSeasonReward(t *testing.T) {
	f := start(t)
	ma, _, _ := f.rewardItems(t)
	w, b := f.players(t, true)
	f.seedRankGames(t, b, "blitz", 280, 9)
	id := playMate(t, w, b, true) // b: 280 -> 300, games 10
	f.tick(t)
	f.pastNovember()
	if !f.rollover(t) {
		t.Fatal("expected rollover")
	}
	ref := "season:2026-11:blitz:ma"
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1 AND item_id = $2 AND ref = $3 AND revoked_at IS NULL`, b.ID, ma, ref); n != 1 {
		t.Fatalf("season grant = %d", n)
	}
	bw := b.Dial(t)

	f.annulGame(t, id)
	f.tick(t)
	if p, pk, _, g := f.rankRow(t, b); p != 280 || pk != 280 || g != 9 {
		t.Fatalf("after: points=%d peak=%d games=%d", p, pk, g)
	}
	if n := owned(t, f, b, ma); n != 0 {
		t.Fatalf("season grant still active: %d", n)
	}
	rr := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetRewardRevoked() != nil }).GetRewardRevoked()
	if rr.ItemId != ma || rr.SourceRef != ref {
		t.Fatalf("RewardRevoked = %v", rr)
	}
}

func TestAnnulKeepsItemWithOtherSource(t *testing.T) {
	f, _, b, item, id := levelScenario(t)
	f.exec(t, `INSERT INTO item_grants (id, user_id, item_id, source, ref, price, granted_at)
	           VALUES (gen_random_uuid(), $1, $2, 'reward', 'season:2026-11:blitz:ma', 0, now())`, b.ID, item)
	bw := b.Dial(t)

	f.annulGame(t, id)
	f.tick(t)
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1 AND item_id = $2 AND ref = 'level:2' AND revoked_at IS NOT NULL`, b.ID, item); n != 1 {
		t.Fatalf("level source not revoked: %d", n)
	}
	if n := owned(t, f, b, item); n != 1 {
		t.Fatalf("remaining sources = %d", n)
	}
	pu := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetProgressionUpdated().GetXpGained() < 0 }).GetProgressionUpdated()
	if len(pu.RevokedItemIds) != 0 {
		t.Fatalf("revoked ids = %v", pu.RevokedItemIds)
	}
	for _, e := range bw.Drain(300 * time.Millisecond) {
		if e.GetRewardRevoked() != nil {
			t.Fatalf("unexpected RewardRevoked %v", e.GetRewardRevoked())
		}
	}
}

func TestAnnulBeforeFinishProcessed(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	id := playMate(t, w, b, true)
	f.exec(t, `UPDATE progression_outbox SET next_attempt_at = $2 WHERE game_id = $1 AND kind = 'finish'`, id, f.clk.Now().Add(time.Hour))
	f.annulGame(t, id)
	if n := f.tick(t); n != 1 {
		t.Fatalf("Tick = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM xp_awards WHERE game_id = $1`, id) + f.count(t, `SELECT count(*) FROM rank_changes WHERE game_id = $1`, id); n != 0 {
		t.Fatalf("effects = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM progression_outbox WHERE game_id = $1 AND processed_at IS NOT NULL`, id); n != 2 {
		t.Fatalf("processed rows = %d", n)
	}
	if f.xpOf(t, b) != 0 {
		t.Fatal("xp changed")
	}
	f.clk.Advance(2 * time.Hour)
	if n := f.tick(t); n != 0 {
		t.Fatalf("later Tick = %d", n)
	}
}

func TestAnnulIdempotent(t *testing.T) {
	f, w, b, item, id := levelScenario(t)
	f.annulGame(t, id)
	f.tick(t)
	f.exec(t, `UPDATE progression_outbox SET processed_at = NULL WHERE game_id = $1 AND kind = 'annul'`, id)
	if n := f.tick(t); n != 1 {
		t.Fatalf("second Tick = %d", n)
	}
	if f.xpOf(t, b) != 80 || f.xpOf(t, w) != 80 {
		t.Fatalf("xp b=%d w=%d", f.xpOf(t, b), f.xpOf(t, w))
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE item_id = $1 AND revoked_at IS NULL`, item); n != 0 {
		t.Fatalf("grants = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM progression_outbox WHERE game_id = $1 AND processed_at IS NULL`, id); n != 0 {
		t.Fatal("annul row unprocessed")
	}
}

func TestAnnulLossKeepsSeasonReward(t *testing.T) {
	f := start(t)
	ma, _, _ := f.rewardItems(t)
	w, b := f.players(t, true)
	f.seedRankGames(t, w, "blitz", 350, 10)
	id := playMate(t, w, b, true) // w loses: 350 -> 335, games 11
	f.tick(t)
	f.pastNovember()
	if !f.rollover(t) {
		t.Fatal("expected rollover")
	}
	if n := owned(t, f, w, ma); n != 1 {
		t.Fatalf("season grant = %d", n)
	}
	f.annulGame(t, id)
	f.tick(t)
	if p, pk, _, g := f.rankRow(t, w); p != 350 || pk != 350 || g != 10 {
		t.Fatalf("after: points=%d peak=%d games=%d", p, pk, g)
	}
	if n := owned(t, f, w, ma); n != 1 {
		t.Fatalf("season grant revoked by annulling a loss: %d", n)
	}
}

func TestAnnulKeepsDailyXPCapConsumed(t *testing.T) {
	f := start(t)
	f.setting(t, "daily_xp_cap", "50")
	w, b := f.players(t, false)
	g1 := playMate(t, w, b, false)
	f.tick(t)
	f.annulGame(t, g1)
	f.tick(t)
	if f.xpOf(t, b) != 0 {
		t.Fatalf("xp after annul = %d", f.xpOf(t, b))
	}
	playMate(t, w, b, false)
	f.tick(t)
	if got := f.xpOf(t, b); got != 20 {
		t.Fatalf("xp = %d, want 20 (annulled XP still counts toward the cap)", got)
	}
}

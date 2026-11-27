package progression_test

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

var novEnd = time.Date(2026, 11, 30, 17, 0, 0, 0, time.UTC) // 00:00 VN on 1 Dec

func (f *fixture) rollover(t *testing.T) bool {
	t.Helper()
	rolled, err := f.api.App.Seasons.Tick(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return rolled
}

func (f *fixture) pastNovember() { f.clk.Advance(novEnd.Sub(t0) + time.Minute) }

func (f *fixture) seedSeason(t *testing.T) {
	t.Helper()
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'active')
	           ON CONFLICT DO NOTHING`)
}

func (f *fixture) seedRankGames(t *testing.T, p *testenv.Player, cat string, peak, games int) {
	t.Helper()
	f.seedSeason(t)
	f.exec(t, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
	           VALUES ('2026-11', $1, $2, $3, $3, 0, $4, now())`, p.ID, cat, peak, games)
}

// rewardItems marks three catalog items reward_only and maps them to ma, tuong, xe.
func (f *fixture) rewardItems(t *testing.T) (a, b, c string) {
	t.Helper()
	rows, err := f.api.Env.Pool.Query(context.Background(), `SELECT id FROM catalog_items WHERE NOT is_default ORDER BY id LIMIT 3`)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	rows.Close()
	if len(ids) != 3 {
		t.Fatalf("catalog items = %d", len(ids))
	}
	f.exec(t, `UPDATE catalog_items SET reward_only = true WHERE id = ANY($1)`, ids)
	f.setting(t, "season_rewards", fmt.Sprintf(`{"ma": %q, "tuong": %q, "xe": %q}`, ids[0], ids[1], ids[2]))
	return ids[0], ids[1], ids[2]
}

func TestRolloverCreatesFirstSeason(t *testing.T) {
	f := start(t)
	if f.rollover(t) {
		t.Fatal("first Tick must not report a rollover")
	}
	if n := f.count(t, `SELECT count(*) FROM seasons WHERE id = '2026-11' AND status = 'active'`); n != 1 {
		t.Fatalf("seasons = %d", n)
	}
	if f.rollover(t) {
		t.Fatal("unexpired season must not roll")
	}
}

func TestRolloverGrantsSeasonRewards(t *testing.T) {
	f := start(t)
	a, b, c := f.rewardItems(t)
	p := f.api.NewPlayer(t, "player-p")
	q := f.api.NewPlayer(t, "player-q")
	r := f.api.NewPlayer(t, "player-r")
	tt := f.api.NewPlayer(t, "player-t")
	del := f.api.NewPlayer(t, "player-d")
	f.seedRankGames(t, del, "blitz", 950, 10)
	f.exec(t, `UPDATE users SET deleted_at = now() WHERE id = $1`, del.ID) // soft-deleted: no rewards
	f.seedRankGames(t, p, "blitz", 950, 10)
	f.seedRankGames(t, q, "blitz", 950, 9)
	f.seedRankGames(t, r, "blitz", 950, 10)
	f.seedRankGames(t, tt, "blitz", 950, 10)
	f.exec(t, `UPDATE users SET banned_until = 'infinity' WHERE id = $1`, r.ID)
	f.exec(t, `UPDATE users SET banned_until = '2026-01-01' WHERE id = $1`, tt.ID) // expired ban
	ws := p.Dial(t)
	bystander := q.Dial(t)

	if f.rollover(t) {
		t.Fatal("rolled before ends_at")
	}
	f.pastNovember()
	if !f.rollover(t) {
		t.Fatal("expected rollover")
	}
	for item, tier := range map[string]string{a: "ma", b: "tuong", c: "xe"} {
		ref := "season:2026-11:blitz:" + tier
		if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1 AND item_id = $2 AND ref = $3 AND revoked_at IS NULL`, p.ID, item, ref); n != 1 {
			t.Fatalf("grant %s = %d", ref, n)
		}
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1`, del.ID); n != 0 {
		t.Fatalf("soft-deleted user grants = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = ANY($1)`, []any{q.ID, r.ID}); n != 0 {
		t.Fatalf("ineligible grants = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1`, tt.ID); n != 3 {
		t.Fatalf("expired-ban grants = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM seasons WHERE id = '2026-11' AND status = 'closed' AND closed_at IS NOT NULL`); n != 1 {
		t.Fatalf("old season not closed")
	}
	if n := f.count(t, `SELECT count(*) FROM seasons WHERE id = '2026-12' AND status = 'active'`); n != 1 {
		t.Fatalf("new season missing")
	}
	got := map[string]bool{}
	for range 3 {
		rg := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetRewardGranted() != nil }).GetRewardGranted()
		got[rg.ItemId] = true
	}
	if !got[a] || !got[b] || !got[c] {
		t.Fatalf("RewardGranted items = %v", got)
	}
	an := bystander.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetAnnouncement() != nil }).GetAnnouncement()
	if an.Message != "Mùa 2026-12 đã bắt đầu." || an.Maintenance {
		t.Fatalf("announcement = %v", an)
	}
}

func TestRolloverSameItemTwoCategories(t *testing.T) {
	f := start(t)
	a, _, _ := f.rewardItems(t)
	f.setting(t, "season_rewards", fmt.Sprintf(`{"ma": %q}`, a))
	p := f.api.NewPlayer(t, "player-p")
	f.seedRankGames(t, p, "bullet", 350, 10)
	f.seedRankGames(t, p, "blitz", 350, 10)
	ws := p.Dial(t)
	f.pastNovember()
	if !f.rollover(t) {
		t.Fatal("expected rollover")
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1 AND item_id = $2`, p.ID, a); n != 2 {
		t.Fatalf("sources = %d", n)
	}
	ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetRewardGranted() != nil })
	n := 0
	for _, e := range ws.Drain(500 * time.Millisecond) {
		if e.GetRewardGranted() != nil {
			n++
		}
	}
	if n != 0 {
		t.Fatalf("extra RewardGranted = %d", n)
	}
}

func TestNextSeasonStartPoints(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	f.seedRankGames(t, b, "blitz", 1350, 10)
	f.pastNovember()
	if !f.rollover(t) {
		t.Fatal("expected rollover")
	}
	if r := rankOf(me(t, b), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 1050 {
		t.Fatalf("projected start = %v", r)
	}
	playMate(t, w, b, true) // black wins
	f.tick(t)
	var start, points int
	if err := f.api.Env.Pool.QueryRow(context.Background(),
		`SELECT start_points, points FROM season_ranks WHERE season_id = '2026-12' AND user_id = $1 AND category = 'blitz'`, b.ID).Scan(&start, &points); err != nil {
		t.Fatal(err)
	}
	if start != 1050 || points != 1070 {
		t.Fatalf("start=%d points=%d, want 1050/1070", start, points)
	}
}

func TestRolloverConcurrent(t *testing.T) {
	f := start(t)
	a, _, _ := f.rewardItems(t)
	f.setting(t, "season_rewards", fmt.Sprintf(`{"ma": %q}`, a))
	for i := range 6 {
		f.seedRankGames(t, f.api.NewPlayer(t, fmt.Sprintf("player%d", i)), "blitz", 400, 10)
	}
	f.pastNovember()
	var wg sync.WaitGroup
	var mu sync.Mutex
	rolled := 0
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := f.api.App.Seasons.Tick(context.Background())
			if err != nil {
				t.Error(err)
			}
			mu.Lock()
			defer mu.Unlock()
			if ok {
				rolled++
			}
		}()
	}
	wg.Wait()
	if rolled != 1 {
		t.Fatalf("rolled = %d", rolled)
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants`); n != 6 {
		t.Fatalf("grants = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM seasons WHERE status = 'active'`); n != 1 {
		t.Fatalf("active seasons = %d", n)
	}
}

func TestRolloverWithProgressionTick(t *testing.T) {
	f := start(t)
	a, _, _ := f.rewardItems(t)
	f.setting(t, "season_rewards", fmt.Sprintf(`{"ma": %q}`, a))
	w, b := f.players(t, true)
	f.seedRankGames(t, w, "blitz", 400, 10)
	f.seedRankGames(t, b, "blitz", 400, 10)
	playMate(t, w, b, true)
	f.pastNovember()
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		if _, err := f.api.App.Progression.Tick(context.Background()); err != nil {
			t.Error(err)
		}
	}()
	go func() {
		defer wg.Done()
		if _, err := f.api.App.Seasons.Tick(context.Background()); err != nil {
			t.Error(err)
		}
	}()
	wg.Wait()
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE item_id = $1`, a); n != 2 {
		t.Fatalf("grants = %d", n)
	}
	f.tick(t) // a deferred game, if any, completes
	if n := f.count(t, `SELECT count(*) FROM progression_outbox WHERE processed_at IS NULL`); n != 0 {
		t.Fatalf("unprocessed outbox = %d", n)
	}
}

func TestClosedSeasonWithoutActive(t *testing.T) {
	f := start(t)
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status, closed_at) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'closed', now())`)
	p := f.api.NewPlayer(t, "player-p")
	if r := rankOf(me(t, p), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r == nil {
		t.Fatal("GetMe should still return ranks")
	}
	if _, err := p.Account.GetPublicProfile(context.Background(), connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: p.ID.String()})); err != nil {
		t.Fatalf("GetPublicProfile: %v", err)
	}
	c := monarchv1connect.NewSeasonServiceClient(f.api.HTTP, f.api.URL)
	res, err := c.GetCurrentSeason(context.Background(), connect.NewRequest(&monarchv1.GetCurrentSeasonRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if id, _, _ := progression.SeasonFor(t0); res.Msg.Season.Id != id {
		t.Fatalf("season = %v", res.Msg.Season)
	}
	// A different active id appearing concurrently must not surface as an error either.
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-12', '2026-11-30T17:00:00Z', '2026-12-31T17:00:00Z', 'active')`)
	if _, err := c.GetCurrentSeason(context.Background(), connect.NewRequest(&monarchv1.GetCurrentSeasonRequest{})); err != nil {
		t.Fatal(err)
	}
}

func TestRolloverFailsWhenNextSeasonExists(t *testing.T) {
	f := start(t)
	a, _, _ := f.rewardItems(t)
	_ = a
	p := f.api.NewPlayer(t, "player-p")
	f.seedRankGames(t, p, "blitz", 950, 10)
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status, closed_at) VALUES ('2026-12', '2026-11-30T17:00:00Z', '2026-12-31T17:00:00Z', 'closed', now())`)
	f.pastNovember()
	for range 2 { // the failure repeats every tick instead of being swallowed
		rolled, err := f.api.App.Seasons.Tick(context.Background())
		if err == nil || rolled {
			t.Fatalf("Tick = %v, %v; want error", rolled, err)
		}
	}
	if n := f.count(t, `SELECT count(*) FROM seasons WHERE id = '2026-11' AND status = 'active'`); n != 1 {
		t.Fatalf("old season must stay active")
	}
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1`, p.ID); n != 0 {
		t.Fatalf("grants committed = %d", n)
	}
}

func TestRolloverRunTicksImmediately(t *testing.T) {
	f := start(t)
	f.seedSeason(t)
	f.pastNovember()
	a := f.api.App
	w := progression.NewRolloverWorker(progression.Deps{
		Pool: f.api.Env.Pool, Queries: store.New(f.api.Env.Pool), Bus: a.Bus, Settings: a.Settings, Now: f.clk.Now,
	}, time.Hour)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() { _ = w.Run(ctx) }()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if f.count(t, `SELECT count(*) FROM seasons WHERE id = '2026-11' AND status = 'closed'`) == 1 {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("season was not closed within 2s of Run starting")
}

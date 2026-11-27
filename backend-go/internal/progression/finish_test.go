package progression_test

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/testenv"
)

var t0 = time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)

var seq atomic.Int64

type fixture struct {
	api *testenv.API
	clk *testenv.Clock
}

func start(t *testing.T) *fixture {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	clk := testenv.NewClock(t0)
	return &fixture{api: testenv.StartAPI(t, testenv.New(t), testenv.WithClock(clk.Now)), clk: clk}
}

func (f *fixture) players(t *testing.T, rated bool) (w, b *testenv.Player) {
	t.Helper()
	var opts []testenv.PlayerOption
	if rated {
		opts = append(opts, testenv.Verified())
	}
	n := seq.Add(1)
	return f.api.NewPlayer(t, fmt.Sprintf("white%d", n), opts...), f.api.NewPlayer(t, fmt.Sprintf("black%d", n), opts...)
}

// open seats w (white) and b in a new 180+0 game.
func open(t *testing.T, w, b *testenv.Player, rated bool) string {
	t.Helper()
	ctx := context.Background()
	res, err := w.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, Rated: rated, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: res.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	return res.Msg.Game.Id
}

func mv(t *testing.T, p *testenv.Player, id, uci string, ply uint32) {
	t.Helper()
	if _, err := p.Game.MakeMove(context.Background(), connect.NewRequest(&monarchv1.MakeMoveRequest{GameId: id, Uci: uci, ExpectedPly: ply})); err != nil {
		t.Fatalf("move %s: %v", uci, err)
	}
}

// playMate plays fool's mate between w and b: black wins by checkmate at ply 4.
func playMate(t *testing.T, w, b *testenv.Player, rated bool) string {
	t.Helper()
	id := open(t, w, b, rated)
	mv(t, w, id, "f2f3", 0)
	mv(t, b, id, "e7e5", 1)
	mv(t, w, id, "g2g4", 2)
	mv(t, b, id, "d8h4", 3)
	return id
}

func (f *fixture) tick(t *testing.T) int {
	t.Helper()
	n, err := f.api.App.Progression.Tick(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func (f *fixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.api.Env.Pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) count(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := f.api.Env.Pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func (f *fixture) setting(t *testing.T, key, val string) {
	t.Helper()
	f.exec(t, `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
	           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, val)
	f.api.App.Settings.Invalidate()
}

func me(t *testing.T, p *testenv.Player) *monarchv1.Me {
	t.Helper()
	res, err := p.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Me
}

func rankOf(m *monarchv1.Me, c monarchv1.RatingCategory) *monarchv1.SeasonRank {
	for _, r := range m.SeasonRanks {
		if r.Category == c {
			return r
		}
	}
	return nil
}

func progressEvent(t *testing.T, ws *testenv.WS) *monarchv1.ProgressionUpdated {
	t.Helper()
	return ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetProgressionUpdated() != nil }).GetProgressionUpdated()
}

func TestXPAfterCasualGame(t *testing.T) {
	f := start(t)
	w, b := f.players(t, false)
	ww, bw := w.Dial(t), b.Dial(t)
	id := playMate(t, w, b, false)
	if n := f.tick(t); n != 1 {
		t.Fatalf("Tick = %d", n)
	}
	for _, c := range []struct {
		name string
		ws   *testenv.WS
		p    *testenv.Player
		xp   int64
	}{{"white", ww, w, 10}, {"black", bw, b, 30}} {
		ev := progressEvent(t, c.ws)
		if ev.GameId != id || ev.XpGained != c.xp || ev.RankDelta != 0 || ev.Level != 1 || ev.LevelUp {
			t.Errorf("%s event = %v", c.name, ev)
		}
		pr := me(t, c.p).Progress
		if pr.Xp != c.xp || pr.Level != 1 || pr.XpIntoLevel != c.xp || pr.XpForNextLevel != 100 {
			t.Errorf("%s progress = %v", c.name, pr)
		}
	}
	if n := f.tick(t); n != 0 {
		t.Fatalf("second Tick = %d", n)
	}
}

func TestRankAfterRatedGame(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	bw := b.Dial(t)
	id := playMate(t, w, b, true)
	f.tick(t)
	ev := progressEvent(t, bw)
	if ev.Category != monarchv1.RatingCategory_RATING_CATEGORY_BLITZ || ev.RankDelta != 20 || ev.RankPoints != 20 ||
		ev.Tier != monarchv1.RankTier_RANK_TIER_PAWN || ev.Division != 3 {
		t.Fatalf("event = %v", ev)
	}
	m := me(t, b)
	r := rankOf(m, monarchv1.RatingCategory_RATING_CATEGORY_BLITZ)
	if r.Points != 20 || r.Games != 1 || r.Tier != monarchv1.RankTier_RANK_TIER_PAWN || r.Division != 3 {
		t.Fatalf("black blitz = %v", r)
	}
	if len(m.SeasonRanks) != 3 || m.SeasonId != "2026-11" {
		t.Fatalf("ranks = %v season %q", m.SeasonRanks, m.SeasonId)
	}
	if r := rankOf(me(t, w), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 0 || r.Games != 1 {
		t.Fatalf("white blitz = %v", r)
	}
	if n := f.count(t, `SELECT count(*) FROM rank_changes WHERE game_id = $1`, id); n != 2 {
		t.Fatalf("rank_changes = %d", n)
	}
	// Public profile carries the same data.
	pp, err := w.Account.GetPublicProfile(context.Background(), connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: b.ID.String()}))
	if err != nil {
		t.Fatal(err)
	}
	if pp.Msg.Profile.Progress.Xp != 30 || len(pp.Msg.Profile.SeasonRanks) != 3 {
		t.Fatalf("profile = %v", pp.Msg.Profile)
	}
}

func seedRank(t *testing.T, f *fixture, p *testenv.Player, cat string, pts int) {
	t.Helper()
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'active')
	           ON CONFLICT DO NOTHING`)
	f.exec(t, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
	           VALUES ('2026-11', $1, $2, $3, $3, 0, 5, now())`, p.ID, cat, pts)
}

func TestUpsetBonus(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	seedRank(t, f, w, "blitz", 600)
	playMate(t, w, b, true)
	f.tick(t)
	if r := rankOf(me(t, b), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 30 {
		t.Fatalf("black = %v, want 30", r)
	}
	if r := rankOf(me(t, w), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 600 || r.Games != 6 {
		t.Fatalf("white = %v, want floor 600", r) // Bishop floor
	}
}

func TestTierFloorOnLoss(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	seedRank(t, f, w, "blitz", 300)
	id := playMate(t, w, b, true)
	f.tick(t)
	if r := rankOf(me(t, w), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 300 {
		t.Fatalf("white = %v", r)
	}
	if d := f.count(t, `SELECT delta FROM rank_changes WHERE game_id = $1 AND user_id = $2`, id, w.ID); d != 0 {
		t.Fatalf("delta = %d", d)
	}
}

func TestRankAntiFarm(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	// Resign at ply 4: no rank, no XP.
	id := open(t, w, b, true)
	mv(t, w, id, "f2f3", 0)
	mv(t, b, id, "e7e5", 1)
	mv(t, w, id, "g2g4", 2)
	mv(t, b, id, "a7a6", 3)
	if _, err := w.Game.Resign(context.Background(), connect.NewRequest(&monarchv1.ResignRequest{GameId: id})); err != nil {
		t.Fatal(err)
	}
	f.tick(t)
	if n := f.count(t, `SELECT count(*) FROM rank_changes`); n != 0 {
		t.Fatalf("rank_changes = %d", n)
	}
	for _, p := range []*testenv.Player{w, b} {
		m := me(t, p)
		if m.Progress.Xp != 0 || rankOf(m, monarchv1.RatingCategory_RATING_CATEGORY_BLITZ).Games != 0 {
			t.Fatalf("after resign: %v", m)
		}
	}
	// Four valid games against the same opponent: the 4th is not ranked.
	for i := 0; i < 4; i++ {
		playMate(t, w, b, true)
		f.tick(t)
	}
	if r := rankOf(me(t, b), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Games != 3 || r.Points != 60 {
		t.Fatalf("black = %v", r)
	}
	if n := f.count(t, `SELECT count(*) FROM rank_changes`); n != 6 {
		t.Fatalf("rank_changes = %d", n)
	}
	if xp := me(t, b).Progress.Xp; xp != 120 {
		t.Fatalf("black xp = %d, want 120", xp)
	}
}

func TestDailyXPCap(t *testing.T) {
	f := start(t)
	f.setting(t, "daily_xp_cap", "50")
	w, b := f.players(t, false)
	for _, want := range []int64{30, 50, 50} {
		playMate(t, w, b, false)
		f.tick(t)
		if xp := me(t, b).Progress.Xp; xp != want {
			t.Fatalf("black xp = %d, want %d", xp, want)
		}
	}
	if n := f.count(t, `SELECT count(*) FROM xp_awards WHERE user_id = $1 AND xp = 0`, b.ID); n != 1 {
		t.Fatalf("zero awards = %d", n)
	}
}

func TestReprocessIsIdempotent(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	id := playMate(t, w, b, true)
	f.tick(t)
	f.exec(t, `UPDATE progression_outbox SET processed_at = NULL WHERE game_id = $1`, id)
	if n := f.tick(t); n != 1 {
		t.Fatalf("reprocess Tick = %d", n)
	}
	m := me(t, b)
	if m.Progress.Xp != 30 || rankOf(m, monarchv1.RatingCategory_RATING_CATEGORY_BLITZ).Games != 1 ||
		rankOf(m, monarchv1.RatingCategory_RATING_CATEGORY_BLITZ).Points != 20 {
		t.Fatalf("black = %v", m)
	}
	if n := f.count(t, `SELECT count(*) FROM rank_changes`); n != 2 {
		t.Fatalf("rank_changes = %d", n)
	}
}

func TestConcurrentTicks(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	ww, bw := w.Dial(t), b.Dial(t)
	playMate(t, w, b, true)
	a := f.api.App
	w2 := progression.NewWorker(progression.Deps{
		Pool: f.api.Env.Pool, Queries: f.api.Env.Queries, Bus: a.Bus, Settings: a.Settings, Now: f.clk.Now,
	}, 0)
	var total atomic.Int64
	var wg sync.WaitGroup
	for _, w := range []interface {
		Tick(context.Context) (int, error)
	}{a.Progression, w2} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			n, err := w.Tick(context.Background())
			if err != nil {
				t.Error(err)
			}
			total.Add(int64(n))
		}()
	}
	wg.Wait()
	if total.Load() != 1 {
		t.Fatalf("processed = %d", total.Load())
	}
	for _, ws := range []*testenv.WS{ww, bw} {
		progressEvent(t, ws)
		for _, e := range ws.Drain(300 * time.Millisecond) {
			if e.GetProgressionUpdated() != nil {
				t.Fatal("duplicate ProgressionUpdated")
			}
		}
	}
	if xp := me(t, b).Progress.Xp; xp != 30 {
		t.Fatalf("xp = %d", xp)
	}
}

func TestLevelRewardRetroactive(t *testing.T) {
	f := start(t)
	w, b := f.players(t, false)
	other := f.api.NewPlayer(t, "other")
	f.exec(t, `UPDATE users SET xp = 150 WHERE id = ANY($1)`, []any{w.ID, b.ID})
	var item string
	if err := f.api.Env.Pool.QueryRow(context.Background(),
		`SELECT id FROM catalog_items WHERE kind = 'boards' AND NOT is_default ORDER BY id LIMIT 1`).Scan(&item); err != nil {
		t.Fatal(err)
	}
	f.exec(t, `UPDATE catalog_items SET reward_only = true WHERE id = $1`, item)
	f.setting(t, "level_rewards", fmt.Sprintf(`[{"level": 2, "item_id": %q}]`, item))
	bw := b.Dial(t)
	playMate(t, w, b, false)
	f.tick(t)
	rg := bw.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetRewardGranted() != nil }).GetRewardGranted()
	if rg.ItemId != item || rg.SourceRef != "level:2" {
		t.Fatalf("RewardGranted = %v", rg)
	}
	for _, p := range []*testenv.Player{w, b} {
		if n := f.count(t, `SELECT count(*) FROM item_grants WHERE user_id = $1 AND item_id = $2 AND ref = 'level:2' AND revoked_at IS NULL`, p.ID, item); n != 1 {
			t.Fatalf("grants = %d", n)
		}
	}
	// A second game grants nothing new.
	f.tick(t)
	if n := f.count(t, `SELECT count(*) FROM item_grants WHERE item_id = $1`, item); n != 2 {
		t.Fatalf("grants = %d", n)
	}
	_, err := other.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: item}))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("Buy reward item: %v", err)
	}
}

func TestGameInClosedSeason(t *testing.T) {
	f := start(t)
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status, closed_at) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'closed', now())`)
	w, b := f.players(t, true)
	playMate(t, w, b, true)
	f.tick(t)
	if n := f.count(t, `SELECT count(*) FROM rank_changes`); n != 0 {
		t.Fatalf("rank_changes = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM xp_awards WHERE xp > 0`); n != 2 {
		t.Fatalf("xp_awards = %d", n)
	}
}

func TestGetCurrentSeason(t *testing.T) {
	f := start(t)
	c := monarchv1connect.NewSeasonServiceClient(f.api.HTTP, f.api.URL)
	res, err := c.GetCurrentSeason(context.Background(), connect.NewRequest(&monarchv1.GetCurrentSeasonRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	id, start, end := progression.SeasonFor(t0)
	s := res.Msg.Season
	if s.Id != id || !s.StartsAt.AsTime().Equal(start) || !s.EndsAt.AsTime().Equal(end) {
		t.Fatalf("season = %v", s)
	}
}

func TestGameBeforeRolloverIsDeferred(t *testing.T) {
	f := start(t)
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'active')`)
	w, b := f.players(t, true)
	f.clk.Advance(time.Date(2026, 11, 30, 17, 0, 5, 0, time.UTC).Sub(t0)) // 00:00:05 VN on 1 Dec
	id := playMate(t, w, b, true)
	if n := f.tick(t); n != 0 {
		t.Fatalf("Tick before rollover = %d", n)
	}
	var attempts int
	if err := f.api.Env.Pool.QueryRow(context.Background(), `SELECT attempts FROM progression_outbox WHERE game_id = $1 AND processed_at IS NULL`, id).Scan(&attempts); err != nil || attempts != 0 {
		t.Fatalf("outbox row: attempts=%d err=%v", attempts, err)
	}
	if n := f.count(t, `SELECT count(*) FROM xp_awards`); n != 0 {
		t.Fatalf("xp_awards = %d", n)
	}
	f.exec(t, `UPDATE seasons SET status = 'closed', closed_at = now() WHERE id = '2026-11'`)
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-12', '2026-11-30T17:00:00Z', '2026-12-31T17:00:00Z', 'active')`)
	f.clk.Advance(10 * time.Second)
	if n := f.tick(t); n != 1 {
		t.Fatalf("Tick after rollover = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM rank_changes WHERE season_id = '2026-12'`); n != 2 {
		t.Fatalf("rank_changes in 2026-12 = %d", n)
	}
	if xp := me(t, b).Progress.Xp; xp != 30 {
		t.Fatalf("xp = %d", xp)
	}
}

func TestSeasonStartOnlyFromPreviousSeason(t *testing.T) {
	f := start(t)
	f.exec(t, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES
		('2026-09', '2026-08-31T17:00:00Z', '2026-09-30T17:00:00Z', 'closed'),
		('2026-10', '2026-09-30T17:00:00Z', '2026-10-31T17:00:00Z', 'closed'),
		('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'active')`)
	w, b := f.players(t, true)
	f.exec(t, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
	           VALUES ('2026-09', $1, 'blitz', 900, 900, 0, 20, now())`, b.ID)
	if r := rankOf(me(t, b), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 0 {
		t.Fatalf("projected start = %d, want 0", r.Points)
	}
	playMate(t, w, b, true)
	f.tick(t)
	if r := rankOf(me(t, b), monarchv1.RatingCategory_RATING_CATEGORY_BLITZ); r.Points != 20 || r.Games != 1 {
		t.Fatalf("black = %v, want 20 points", r)
	}
	// Played the immediately preceding season: drop of 300.
	f.exec(t, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
	           VALUES ('2026-10', $1, 'rapid', 900, 900, 0, 20, now())`, b.ID)
	if r := rankOf(me(t, b), monarchv1.RatingCategory_RATING_CATEGORY_RAPID); r.Points != 600 {
		t.Fatalf("projected rapid start = %d, want 600", r.Points)
	}
}

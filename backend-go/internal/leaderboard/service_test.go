package leaderboard_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/testenv"
)

var t0 = time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)

func start(t *testing.T, opts ...testenv.APIOption) *testenv.API {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	clk := testenv.NewClock(t0)
	opts = append([]testenv.APIOption{testenv.WithClock(clk.Now)}, opts...)
	return testenv.StartAPI(t, testenv.New(t), opts...)
}

func exec(t *testing.T, a *testenv.API, sql string, args ...any) {
	t.Helper()
	if _, err := a.Env.Pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("exec %q: %v", sql, err)
	}
}

// addUser inserts a user row directly and returns its id.
func addUser(t *testing.T, a *testenv.API, name string) string {
	t.Helper()
	var id string
	err := a.Env.Pool.QueryRow(context.Background(),
		`INSERT INTO users (id, email, display_name) VALUES (gen_random_uuid(), $1, $2) RETURNING id::text`,
		name+"@example.com", name).Scan(&id)
	if err != nil {
		t.Fatalf("addUser: %v", err)
	}
	return id
}

func addRating(t *testing.T, a *testenv.API, id string, rating, games int, updated time.Time) {
	t.Helper()
	exec(t, a, `INSERT INTO ratings (user_id, category, rating, games, updated_at) VALUES ($1, 'blitz', $2, $3, $4)`,
		id, rating, games, updated)
}

func get(t *testing.T, c interface {
	GetLeaderboard(context.Context, *connect.Request[monarchv1.GetLeaderboardRequest]) (*connect.Response[monarchv1.GetLeaderboardResponse], error)
}, req *monarchv1.GetLeaderboardRequest) *monarchv1.GetLeaderboardResponse {
	t.Helper()
	res, err := c.GetLeaderboard(context.Background(), connect.NewRequest(req))
	if err != nil {
		t.Fatalf("GetLeaderboard: %v", err)
	}
	return res.Msg
}

func blitz(kind monarchv1.LeaderboardKind) *monarchv1.GetLeaderboardRequest {
	return &monarchv1.GetLeaderboardRequest{Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Kind: kind}
}

func names(r *monarchv1.GetLeaderboardResponse) []string {
	var out []string
	for _, e := range r.Entries {
		out = append(out, e.User.DisplayName)
	}
	return out
}

func eq(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestEloLeaderboardFilters(t *testing.T) {
	a := start(t)
	day := 24 * time.Hour
	addRating(t, a, addUser(t, a, "ok"), 1500, 12, t0.Add(-day))
	addRating(t, a, addUser(t, a, "fewgames"), 1600, 9, t0.Add(-day))
	addRating(t, a, addUser(t, a, "stale"), 1550, 15, t0.Add(-31*day))
	banned := addUser(t, a, "banned")
	addRating(t, a, banned, 1700, 20, t0.Add(-day))
	exec(t, a, `UPDATE users SET banned_until = 'infinity' WHERE id = $1`, banned)
	expired := addUser(t, a, "expiredban")
	addRating(t, a, expired, 1400, 10, t0.Add(-day))
	exec(t, a, `UPDATE users SET banned_until = $2 WHERE id = $1`, expired, t0.Add(-time.Hour))

	res := get(t, a.Guest().Leaderboard, blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_ELO))
	if got, want := names(res), []string{"ok", "expiredban"}; !eq(got, want) {
		t.Fatalf("entries = %v, want %v", got, want)
	}
	if e := res.Entries[0]; e.Rating != 1500 || e.Games != 12 || e.Rank != 1 {
		t.Fatalf("entry = %v", e)
	}
}

func TestEloLeaderboardOrderAndRank(t *testing.T) {
	a := start(t)
	addRating(t, a, addUser(t, a, "few"), 1500, 10, t0)
	addRating(t, a, addUser(t, a, "many"), 1500, 30, t0)
	addRating(t, a, addUser(t, a, "top"), 1800, 10, t0)

	// UNSPECIFIED kind behaves as ELO.
	res := get(t, a.Guest().Leaderboard, blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_UNSPECIFIED))
	if got, want := names(res), []string{"top", "many", "few"}; !eq(got, want) {
		t.Fatalf("order = %v, want %v", got, want)
	}
	for i, e := range res.Entries {
		if e.Rank != uint32(i+1) {
			t.Fatalf("rank[%d] = %d", i, e.Rank)
		}
	}
}

func TestLeaderboardCache(t *testing.T) {
	const ttl = 300 * time.Millisecond
	a := start(t, testenv.WithLeaderboardTTL(ttl))
	id := addUser(t, a, "cached")
	addRating(t, a, id, 1500, 10, t0)
	g := a.Guest().Leaderboard
	req := blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_ELO)

	if r := get(t, g, req); r.Entries[0].Rating != 1500 {
		t.Fatalf("first read = %d", r.Entries[0].Rating)
	}
	exec(t, a, `UPDATE ratings SET rating = 1900 WHERE user_id = $1`, id)
	if r := get(t, g, req); r.Entries[0].Rating != 1500 {
		t.Fatalf("within TTL = %d, want stale 1500", r.Entries[0].Rating)
	}
	time.Sleep(ttl + 700*time.Millisecond)
	if r := get(t, g, req); r.Entries[0].Rating != 1900 {
		t.Fatalf("after TTL = %d, want 1900", r.Entries[0].Rating)
	}
}

func TestSeasonLeaderboard(t *testing.T) {
	a := start(t)
	var sid string
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT id FROM seasons WHERE status = 'active'`).Scan(&sid); err != nil {
		exec(t, a, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'active')`)
		sid = "2026-11"
	}
	exec(t, a, `INSERT INTO seasons (id, starts_at, ends_at, status, closed_at) VALUES ('2026-10', '2026-09-30T17:00:00Z', '2026-10-31T17:00:00Z', 'closed', now()) ON CONFLICT DO NOTHING`)
	pts := map[string]int{"king": 1600, "queen": 1320, "pawn": 40}
	for n, p := range pts {
		id := addUser(t, a, n)
		exec(t, a, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
			VALUES ($1, $2, 'blitz', $3, $3, 0, 4, $4)`, sid, id, p, t0)
		// A closed-season row must not leak into the current board.
		exec(t, a, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
			VALUES ('2026-10', $1, 'blitz', 9999, 9999, 0, 4, $2)`, id, t0)
	}
	bad := addUser(t, a, "banned")
	exec(t, a, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
		VALUES ($1, $2, 'blitz', 2000, 2000, 0, 4, $3)`, sid, bad, t0)
	exec(t, a, `UPDATE users SET banned_until = 'infinity' WHERE id = $1`, bad)
	gone := addUser(t, a, "deleted")
	exec(t, a, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
		VALUES ($1, $2, 'blitz', 2500, 2500, 0, 4, $3)`, sid, gone, t0)
	exec(t, a, `UPDATE users SET deleted_at = $2 WHERE id = $1`, gone, t0)

	res := get(t, a.Guest().Leaderboard, blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_SEASON_RANK))
	if res.SeasonId != sid {
		t.Fatalf("season_id = %q, want %q", res.SeasonId, sid)
	}
	if got, want := names(res), []string{"king", "queen", "pawn"}; !eq(got, want) {
		t.Fatalf("order = %v, want %v", got, want)
	}
	for _, e := range res.Entries {
		tier, div := progression.TierOf(int(e.RankPoints))
		if e.Rating != 0 || e.Tier != tier.Proto() || e.Division != uint32(div) || e.RankPoints != int32(pts[e.User.DisplayName]) || e.Games != 4 {
			t.Fatalf("entry %s = %v", e.User.DisplayName, e)
		}
	}
}

func TestLeaderboardPaging(t *testing.T) {
	a := start(t)
	for i := 0; i < 105; i++ {
		addRating(t, a, addUser(t, a, fmt.Sprintf("p%03d", i)), 1000+i, 10, t0)
	}
	req := blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_ELO)
	req.Page = &monarchv1.PageRequest{Page: 2, PageSize: 50}
	res := get(t, a.Guest().Leaderboard, req)
	if len(res.Entries) != 50 || res.Entries[0].Rank != 51 || res.Entries[49].Rank != 100 {
		t.Fatalf("page 2 = %d entries, first rank %d", len(res.Entries), res.Entries[0].Rank)
	}
	if res.Page.Total != 100 || res.Page.Page != 2 || res.Page.PageSize != 50 {
		t.Fatalf("page info = %v", res.Page)
	}
	req.Page = &monarchv1.PageRequest{Page: 3, PageSize: 50}
	if r := get(t, a.Guest().Leaderboard, req); len(r.Entries) != 0 || r.Page.Total != 100 {
		t.Fatalf("page 3 = %v", r)
	}
	// Default page size is 50.
	req.Page = nil
	if r := get(t, a.Guest().Leaderboard, req); len(r.Entries) != 50 || r.Page.PageSize != 50 {
		t.Fatalf("default page = %d entries", len(r.Entries))
	}
}

// A cache hit must not touch the database for the active season: a rollover
// in the DB is seen only after the TTL.
func TestActiveSeasonCached(t *testing.T) {
	const ttl = 300 * time.Millisecond
	a := start(t, testenv.WithLeaderboardTTL(ttl))
	exec(t, a, `UPDATE seasons SET status = 'closed', closed_at = now() WHERE status = 'active'`)
	exec(t, a, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2090-01', '2089-12-31T17:00:00Z', '2090-01-31T17:00:00Z', 'active') ON CONFLICT (id) DO UPDATE SET status = 'active', closed_at = NULL`)
	g := a.Guest().Leaderboard
	req := blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_SEASON_RANK)
	if r := get(t, g, req); r.SeasonId != "2090-01" {
		t.Fatalf("season = %q", r.SeasonId)
	}
	exec(t, a, `UPDATE seasons SET status = 'closed', closed_at = now() WHERE id = '2090-01'`)
	exec(t, a, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2090-02', '2090-01-31T17:00:00Z', '2090-02-28T17:00:00Z', 'active')`)
	if r := get(t, g, req); r.SeasonId != "2090-01" {
		t.Fatalf("within TTL season = %q, want cached 2090-01", r.SeasonId)
	}
	time.Sleep(ttl + 700*time.Millisecond)
	if r := get(t, g, req); r.SeasonId != "2090-02" {
		t.Fatalf("after TTL season = %q, want 2090-02", r.SeasonId)
	}
}

func TestLeaderboardHidesDeletedUsers(t *testing.T) {
	a := start(t)
	day := 24 * time.Hour
	addRating(t, a, addUser(t, a, "alive"), 1500, 12, t0.Add(-day))
	gone := addUser(t, a, "gone")
	addRating(t, a, gone, 1700, 20, t0.Add(-day))
	exec(t, a, `UPDATE users SET deleted_at = $2 WHERE id = $1`, gone, t0)

	res := get(t, a.Guest().Leaderboard, blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_ELO))
	if got, want := names(res), []string{"alive"}; !eq(got, want) {
		t.Fatalf("elo entries = %v, want %v", got, want)
	}
}

const lookJSON = `{"body":"nu","outfit":"hoang-gia","top":"#3d7a6c","bottom":"#2b3440","hair":"#1c1714","skin":"#e3b48d"}`

func TestLeaderboardEntriesCarryAppearance(t *testing.T) {
	a := start(t)
	day := 24 * time.Hour
	with, without, broken := addUser(t, a, "with"), addUser(t, a, "without"), addUser(t, a, "broken")
	for i, id := range []string{with, without, broken} {
		addRating(t, a, id, 1500-i, 12, t0.Add(-day))
	}
	exec(t, a, `UPDATE users SET avatar_appearance = $2::jsonb WHERE id = $1`, with, lookJSON)
	// An outfit that no longer exists must be dropped, not break the list.
	exec(t, a, `UPDATE users SET avatar_appearance = '{"body":"nam","outfit":"gone"}'::jsonb WHERE id = $1`, broken)

	res := get(t, a.Guest().Leaderboard, blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_ELO))
	if got := names(res); !eq(got, []string{"with", "without", "broken"}) {
		t.Fatalf("entries = %v", got)
	}
	if ap := res.Entries[0].Appearance; ap == nil || ap.Body != "nu" || ap.Outfit != "hoang-gia" || ap.SkinColor != "#e3b48d" {
		t.Fatalf("appearance = %v", ap)
	}
	if res.Entries[1].Appearance != nil || res.Entries[2].Appearance != nil {
		t.Fatalf("expected no appearance: %v / %v", res.Entries[1].Appearance, res.Entries[2].Appearance)
	}
}

func TestSeasonLeaderboardCarriesAppearance(t *testing.T) {
	a := start(t)
	var sid string
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT id FROM seasons WHERE status = 'active'`).Scan(&sid); err != nil {
		exec(t, a, `INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ('2026-11', '2026-10-31T17:00:00Z', '2026-11-30T17:00:00Z', 'active')`)
		sid = "2026-11"
	}
	id := addUser(t, a, "seasoned")
	exec(t, a, `UPDATE users SET avatar_appearance = $2::jsonb WHERE id = $1`, id, lookJSON)
	exec(t, a, `INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
		VALUES ($1, $2, 'blitz', 120, 120, 0, 3, $3)`, sid, id, t0)
	res := get(t, a.Guest().Leaderboard, blitz(monarchv1.LeaderboardKind_LEADERBOARD_KIND_SEASON_RANK))
	if len(res.Entries) != 1 {
		t.Fatalf("entries = %v", res.Entries)
	}
	if ap := res.Entries[0].Appearance; ap == nil || ap.Outfit != "hoang-gia" {
		t.Fatalf("appearance = %v", ap)
	}
}

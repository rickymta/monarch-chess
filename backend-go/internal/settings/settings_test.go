package settings_test

import (
	"encoding/json"
	"strings"

	"context"
	"github.com/google/uuid"
	"log/slog"
	"testing"
	"time"

	"monarch/backend/internal/settings"
	"monarch/backend/internal/testenv"
)

func TestSettingsDefaultsAndOverride(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	log := slog.Default()

	got, err := settings.NewStore(env.Queries, 0, log).Get(ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := settings.Defaults()
	if len(got.TimeControls) != len(want.TimeControls) || got.WinPoints != want.WinPoints ||
		got.DailyWinPointsCap != want.DailyWinPointsCap || got.FirstMoveTimeout != want.FirstMoveTimeout ||
		got.DisconnectTimeout != want.DisconnectTimeout || got.RoomExpiry != want.RoomExpiry {
		t.Fatalf("empty table: got %+v want %+v", got, want)
	}

	ins := func(key, val string) {
		t.Helper()
		if _, err := env.Pool.Exec(ctx,
			`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())`, key, val); err != nil {
			t.Fatal(err)
		}
	}
	ins("win_points", `25`)
	ins("first_move_timeout_seconds", `"abc"`)
	ins("daily_win_points_cap", `-5`)
	ins("disconnect_timeout_seconds", `null`)
	ins("time_controls", `[]`)
	ins("room_expiry_minutes", `10`)

	got, err = settings.NewStore(env.Queries, 0, log).Get(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got.WinPoints != 25 {
		t.Fatalf("WinPoints = %d, want 25", got.WinPoints)
	}
	if got.FirstMoveTimeout != 30*time.Second {
		t.Fatalf("FirstMoveTimeout = %v, want 30s", got.FirstMoveTimeout)
	}
	if got.DisconnectTimeout != 60*time.Second {
		t.Fatalf("null not rejected: %v", got.DisconnectTimeout)
	}
	if got.DailyWinPointsCap != 100 {
		t.Fatalf("negative cap not rejected: %d", got.DailyWinPointsCap)
	}
	if len(got.TimeControls) != 9 {
		t.Fatalf("empty array not rejected: %d", len(got.TimeControls))
	}
	if got.RoomExpiry != 10*time.Minute {
		t.Fatalf("RoomExpiry = %v", got.RoomExpiry)
	}
}

func TestNullKeepsDefault(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	for _, k := range []string{"win_points", "daily_win_points_cap", "time_controls"} {
		if _, err := env.Pool.Exec(ctx,
			`INSERT INTO settings (key, value, updated_at) VALUES ($1, 'null'::jsonb, now())`, k); err != nil {
			t.Fatal(err)
		}
	}
	got, err := settings.NewStore(env.Queries, 0, slog.Default()).Get(ctx)
	if err != nil {
		t.Fatal(err)
	}
	d := settings.Defaults()
	if got.WinPoints != d.WinPoints || got.DailyWinPointsCap != d.DailyWinPointsCap || len(got.TimeControls) != len(d.TimeControls) {
		t.Fatalf("null overrode defaults: %+v", got)
	}
}

func TestAllows(t *testing.T) {
	s := settings.Defaults()
	if !s.Allows(settings.TimeControl{InitialSeconds: 180, IncrementSeconds: 2}) {
		t.Fatal("3+2 should be allowed")
	}
	if s.Allows(settings.TimeControl{InitialSeconds: 61, IncrementSeconds: 0}) {
		t.Fatal("61+0 should not be allowed")
	}
}

func TestProgressionDefaults(t *testing.T) {
	env := testenv.New(t)
	got, err := settings.NewStore(env.Queries, 0, slog.Default()).Get(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	ints := map[string][2]int{
		"XPWin": {got.XPWin, 30}, "XPDraw": {got.XPDraw, 20}, "XPLoss": {got.XPLoss, 10},
		"DailyXPCap": {got.DailyXPCap, 300}, "RankWin": {got.RankWin, 20}, "RankDraw": {got.RankDraw, 3},
		"RankLoss": {got.RankLoss, 15}, "UpsetPerTier": {got.RankUpsetBonusPerTier, 5},
		"UpsetMax": {got.RankUpsetBonusMax, 15}, "SeasonMinGames": {got.SeasonMinGames, 10},
		"RankMinPly": {got.RankMinPly, 20}, "PerOpponent": {got.RankDailyGamesPerOpponent, 3},
	}
	for name, v := range ints {
		if v[0] != v[1] {
			t.Errorf("%s = %d, want %d", name, v[0], v[1])
		}
	}
	if len(got.LevelRewards) != 0 || len(got.SeasonRewards) != 0 {
		t.Fatalf("rewards should default empty: %+v %+v", got.LevelRewards, got.SeasonRewards)
	}
}

func TestRewardSettingsValidation(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	log := slog.Default()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := env.Pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	set := func(key, val string) {
		exec(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
		      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, val)
	}
	get := func() settings.Snapshot {
		t.Helper()
		s, err := settings.NewStore(env.Queries, 0, log).Get(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	exec(`INSERT INTO catalog_items (id, kind, name, price, sort_order) VALUES ('rw1', 'boards', 'r', 0, 1)`)
	set("level_rewards", `[{"level": 5, "item_id": "rw1"}]`)
	set("season_rewards", `{"xe": "rw1"}`)

	s := get()
	if len(s.LevelRewards) != 0 || len(s.SeasonRewards) != 0 {
		t.Fatalf("non reward_only item accepted: %+v %+v", s.LevelRewards, s.SeasonRewards)
	}
	exec(`UPDATE catalog_items SET reward_only = true WHERE id = 'rw1'`)
	s = get()
	if len(s.LevelRewards) != 1 || s.LevelRewards[0] != (settings.LevelReward{Level: 5, ItemID: "rw1"}) {
		t.Fatalf("LevelRewards = %+v", s.LevelRewards)
	}
	if s.SeasonRewards["xe"] != "rw1" {
		t.Fatalf("SeasonRewards = %+v", s.SeasonRewards)
	}

	set("season_rewards", `{"tot": "rw1"}`)
	if s := get(); len(s.SeasonRewards) != 0 {
		t.Fatalf("tier tot accepted: %+v", s.SeasonRewards)
	}
	set("level_rewards", `[{"level": 1, "item_id": "rw1"}]`)
	if s := get(); len(s.LevelRewards) != 0 {
		t.Fatalf("level 1 accepted: %+v", s.LevelRewards)
	}
	set("level_rewards", `[{"level": 3, "item_id": "nope"}]`)
	if s := get(); len(s.LevelRewards) != 0 {
		t.Fatalf("unknown item accepted: %+v", s.LevelRewards)
	}
}

func TestInvalidateRereads(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	st := settings.NewStore(env.Queries, time.Hour, slog.Default())
	if s, _ := st.Get(ctx); s.XPWin != 30 {
		t.Fatalf("XPWin = %d", s.XPWin)
	}
	if _, err := env.Pool.Exec(ctx, `INSERT INTO settings (key, value, updated_at) VALUES ('xp_win', '50', now())`); err != nil {
		t.Fatal(err)
	}
	if s, _ := st.Get(ctx); s.XPWin != 30 {
		t.Fatal("cache not honoured")
	}
	st.Invalidate()
	if s, _ := st.Get(ctx); s.XPWin != 50 {
		t.Fatalf("after Invalidate XPWin = %d", s.XPWin)
	}
}

func TestSettingsNewKeysDefaultsAndParse(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	log := slog.Default()

	d := settings.Defaults()
	if d.MMInitialRange != 100 || d.MMRangeStep != 50 || d.MMRangeStepEvery != 5*time.Second ||
		d.MMAnyAfter != 30*time.Second || d.MMRematchCooldown != 120*time.Second ||
		d.EloDailyGamesPerOpponent != 3 || d.Maintenance || d.MaintenanceMessage != "" || d.Banner != "" {
		t.Fatalf("defaults: %+v", d)
	}

	ins := func(key, val string) {
		t.Helper()
		if _, err := env.Pool.Exec(ctx,
			`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())`, key, val); err != nil {
			t.Fatal(err)
		}
	}
	ins("mm_initial_range", `0`)
	ins("mm_range_step", `75`)
	ins("mm_range_step_seconds", `0`) // below min 1: keeps default
	ins("mm_any_after_seconds", `45`)
	ins("mm_rematch_cooldown_seconds", `0`)
	ins("elo_daily_games_per_opponent", `0`) // below min 1: keeps default
	ins("maintenance", `{"enabled":true,"message":"Bảo trì"}`)
	ins("announcement_banner", `"`+strings.Repeat("x", 501)+`"`)

	got, err := settings.NewStore(env.Queries, 0, log).Get(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got.MMInitialRange != 0 || got.MMRangeStep != 75 || got.MMRangeStepEvery != 5*time.Second ||
		got.MMAnyAfter != 45*time.Second || got.MMRematchCooldown != 0 || got.EloDailyGamesPerOpponent != 3 {
		t.Fatalf("parse: %+v", got)
	}
	if !got.Maintenance || got.MaintenanceMessage != "Bảo trì" {
		t.Fatalf("maintenance: %v %q", got.Maintenance, got.MaintenanceMessage)
	}
	if got.Banner != "" {
		t.Fatalf("501-char banner accepted: %d", len(got.Banner))
	}
}

func TestStoreSetRejectsInvalid(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	st := settings.NewStore(env.Queries, 0, slog.Default())
	for key, val := range map[string]string{
		"maintenance":           `{"enabled":"x"}`,
		"announcement_banner":   `"` + strings.Repeat("x", 501) + `"`,
		"mm_range_step_seconds": `0`,
		"no_such_key":           `1`,
	} {
		if err := st.Set(ctx, key, json.RawMessage(val), uuid.Nil); err == nil {
			t.Fatalf("Set(%s) accepted invalid value", key)
		}
	}
	var n int
	if err := env.Pool.QueryRow(ctx, `SELECT count(*) FROM settings`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("rows written: %d %v", n, err)
	}
}

func TestStoreSetWritesAndInvalidates(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	fixed := time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)
	st := settings.NewStore(env.Queries, time.Hour, slog.Default()).WithClock(func() time.Time { return fixed })
	if _, err := st.Get(ctx); err != nil { // warm the cache
		t.Fatal(err)
	}
	if err := st.Set(ctx, "mm_range_step", json.RawMessage(`70`), uuid.Nil); err != nil {
		t.Fatal(err)
	}
	got, err := st.Get(ctx)
	if err != nil || got.MMRangeStep != 70 {
		t.Fatalf("after Set: %d %v", got.MMRangeStep, err)
	}
	var at time.Time
	if err := env.Pool.QueryRow(ctx, `SELECT updated_at FROM settings WHERE key='mm_range_step'`).Scan(&at); err != nil || !at.Equal(fixed) {
		t.Fatalf("updated_at = %v %v", at, err)
	}
	// Upsert replaces.
	if err := st.Set(ctx, "mm_range_step", json.RawMessage(`80`), uuid.Nil); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.Get(ctx); got.MMRangeStep != 80 {
		t.Fatalf("upsert: %d", got.MMRangeStep)
	}
}

func TestStoreSetRejectsUnknownRewardItem(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	st := settings.NewStore(env.Queries, 0, slog.Default())
	for key, val := range map[string]string{
		"level_rewards":  `[{"level":5,"item_id":"missing"}]`,
		"season_rewards": `{"vua":"missing"}`,
	} {
		if err := st.Set(ctx, key, json.RawMessage(val), uuid.Nil); err == nil {
			t.Fatalf("Set(%s) accepted a nonexistent item", key)
		}
	}
	var n int
	if err := env.Pool.QueryRow(ctx, `SELECT count(*) FROM settings`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("rows written: %d %v", n, err)
	}
}

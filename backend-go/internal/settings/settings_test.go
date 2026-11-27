package settings_test

import (
	"context"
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

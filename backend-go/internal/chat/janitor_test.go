package chat_test

import (
	"testing"
	"time"

	"monarch/backend/internal/testenv"
)

func TestJanitorTick(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	clock := testenv.NewClock(now)
	api := start(t, testenv.WithClock(clock.Now))
	a := api.NewPlayer(t, "Alice")
	game := gameChannel(newID())
	insert := func(channel, body string, age time.Duration) {
		t.Helper()
		if _, err := api.Env.Pool.Exec(ctx,
			`INSERT INTO chat_messages(id, channel, user_id, body, created_at) VALUES (gen_random_uuid(), $1, $2, $3, $4)`,
			channel, a.ID, body, now.Add(-age)); err != nil {
			t.Fatal(err)
		}
	}
	day := 24 * time.Hour
	insert("global", "g-old", 31*day)
	insert("global", "g-new", 29*day)
	insert(game, "p-old", 181*day)
	insert(game, "p-mid", 100*day) // older than the global limit, within the game limit
	insert(game, "p-new", day)
	// more than one batch of expired global rows
	if _, err := api.Env.Pool.Exec(ctx,
		`INSERT INTO chat_messages(id, channel, user_id, body, created_at)
		 SELECT gen_random_uuid(), 'global', $1, 'bulk', $2::timestamptz - interval '40 days' - n * interval '1 second' FROM generate_series(1, 2500) n`,
		a.ID, now); err != nil {
		t.Fatal(err)
	}

	if err := api.App.ChatJanitor.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	rows, err := api.Env.Pool.Query(ctx, `SELECT body FROM chat_messages ORDER BY body`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var b string
		if err := rows.Scan(&b); err != nil {
			t.Fatal(err)
		}
		got = append(got, b)
	}
	if join(got) != "g-new|p-mid|p-new" {
		t.Fatalf("remaining = %v", got)
	}

	// a shorter retention setting applies on the next tick
	if _, err := api.Env.Pool.Exec(ctx, `INSERT INTO settings(key, value, updated_at) VALUES ('chat_game_retention_days', '50', now())`); err != nil {
		t.Fatal(err)
	}
	api.App.Settings.Invalidate()
	if err := api.App.ChatJanitor.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, api, `SELECT count(*) FROM chat_messages WHERE body = 'p-mid'`); n != 0 {
		t.Fatal("p-mid survived the shorter retention")
	}
	if n := countRows(t, api, `SELECT count(*) FROM chat_messages`); n != 2 {
		t.Fatalf("remaining rows = %d", n)
	}
}

func TestJanitorKeepsReportEvidence(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	clock := testenv.NewClock(now)
	api := start(t, testenv.WithClock(clock.Now))
	a, b := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob")
	var id string
	if err := api.Env.Pool.QueryRow(ctx,
		`INSERT INTO chat_messages(id, channel, user_id, body, created_at) VALUES (gen_random_uuid(), 'global', $1, 'rude', $2) RETURNING id::text`,
		a.ID, now.Add(-40*24*time.Hour)).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := api.Env.Pool.Exec(ctx,
		`INSERT INTO reports(id, reporter_id, target_id, reason, details, status, created_at, chat_message_id, chat_body)
		 VALUES (gen_random_uuid(), $1, $2, 'abuse', '', 'open', $3, $4, 'rude')`, b.ID, a.ID, now, id); err != nil {
		t.Fatal(err)
	}
	if err := api.App.ChatJanitor.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	var link *string
	var body string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT chat_message_id::text, chat_body FROM reports`).Scan(&link, &body); err != nil {
		t.Fatal(err)
	}
	if link != nil || body != "rude" {
		t.Fatalf("report link=%v body=%q", link, body)
	}
}

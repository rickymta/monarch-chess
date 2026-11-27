package migrations_test

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"monarch/backend/db/migrations"
	"monarch/backend/internal/testenv"
)

func TestMigrationsUpDown(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()
	db := stdlib.OpenDBFromPool(env.Pool)
	defer db.Close()

	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	cur, err := p.GetDBVersion(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if cur < 4 {
		t.Fatalf("expected migrations applied through 00004, got version %d", cur)
	}
	if _, err := p.DownTo(ctx, 3); err != nil {
		t.Fatalf("down to 3: %v", err)
	}
	var n int
	if err := env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.tables WHERE table_name = 'games'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatal("games table still exists after down")
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
}

func TestPointTransactionsAppendOnly(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()
	const uid = "00000000-0000-7000-8000-000000000001"
	if _, err := env.Pool.Exec(ctx,
		`INSERT INTO users (id, email, display_name) VALUES ($1, 'a@example.com', 'a')`, uid); err != nil {
		t.Fatal(err)
	}
	if _, err := env.Pool.Exec(ctx,
		`INSERT INTO point_transactions (id, user_id, delta, reason, created_at)
		 VALUES ('00000000-0000-7000-8000-000000000002', $1, 10, 'game_win', now())`, uid); err != nil {
		t.Fatalf("insert: %v", err)
	}
	if _, err := env.Pool.Exec(ctx, `UPDATE point_transactions SET delta = 99`); err == nil {
		t.Error("UPDATE should be rejected")
	}
	if _, err := env.Pool.Exec(ctx, `DELETE FROM point_transactions`); err == nil {
		t.Error("DELETE should be rejected")
	}
	if _, err := env.Pool.Exec(ctx,
		`INSERT INTO point_transactions (id, user_id, delta, reason, created_at)
		 VALUES ('00000000-0000-7000-8000-000000000003', $1, 0, 'game_win', now())`, uid); err == nil {
		t.Error("delta 0 should be rejected")
	}
}

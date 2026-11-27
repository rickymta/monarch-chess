package migrations_test

import (
	"context"
	"fmt"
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

func TestMigrationsUpDownProgression(t *testing.T) {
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
	if cur < 5 {
		t.Fatalf("expected migrations applied through 00005, got version %d", cur)
	}
	if _, err := p.DownTo(ctx, 4); err != nil {
		t.Fatalf("down to 4: %v", err)
	}
	var n int
	if err := env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.tables WHERE table_name IN ('item_grants','seasons','progression_outbox')`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatal("progression tables still exist after down")
	}
	if err := env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.tables WHERE table_name = 'purchases'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("purchases not restored: n=%d err=%v", n, err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
}

func TestItemGrantsConstraints(t *testing.T) {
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
		`INSERT INTO catalog_items (id, kind, name, price, sort_order) VALUES ('it1', 'boards', 'x', 0, 1)`); err != nil {
		t.Fatal(err)
	}
	n := 0
	grant := func(source, ref string) error {
		n++
		_, err := env.Pool.Exec(ctx,
			`INSERT INTO item_grants (id, user_id, item_id, source, ref, granted_at)
			 VALUES ($1, $2, 'it1', $3, $4, now())`,
			fmt.Sprintf("00000000-0000-7000-8000-0000000001%02d", n), uid, source, ref)
		return err
	}
	if err := grant("purchase", "purchase"); err != nil {
		t.Fatalf("first purchase: %v", err)
	}
	if err := grant("purchase", "purchase2"); err == nil {
		t.Error("second purchase of the same item should be rejected")
	}
	if err := grant("reward", "level:10"); err != nil {
		t.Errorf("reward: %v", err)
	}
	if err := grant("reward", "season:2026-12:blitz:xe"); err != nil {
		t.Errorf("reward from another ref: %v", err)
	}
	if err := grant("reward", "level:10"); err == nil {
		t.Error("same (user, ref, item) should be rejected")
	}
	if err := grant("gift", "x"); err == nil {
		t.Error("unknown source should be rejected")
	}
}

func TestOneActiveSeason(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()
	ins := func(id, status string) error {
		_, err := env.Pool.Exec(ctx,
			`INSERT INTO seasons (id, starts_at, ends_at, status) VALUES ($1, now(), now(), $2)`, id, status)
		return err
	}
	if err := ins("2026-11", "active"); err != nil {
		t.Fatal(err)
	}
	if err := ins("2026-12", "active"); err == nil {
		t.Error("second active season should be rejected")
	}
	if err := ins("2026-10", "closed"); err != nil {
		t.Errorf("closed season: %v", err)
	}
	if err := ins("26-1", "closed"); err == nil {
		t.Error("bad season id should be rejected")
	}
}

func TestMigration00006(t *testing.T) {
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
	exists := func(q string, args ...any) bool {
		var n int
		if err := env.Pool.QueryRow(ctx, q, args...).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n > 0
	}
	hasIndex := func(name string) bool {
		return exists(`SELECT count(*) FROM pg_indexes WHERE indexname = $1`, name)
	}
	hasSource := func() bool {
		return exists(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'games' AND column_name = 'source'`)
	}
	if !hasSource() || !hasIndex("games_live_idx") || !hasIndex("rating_changes_user_created_idx") {
		t.Fatal("00006 objects missing after Up")
	}
	var def string
	if err := env.Pool.QueryRow(ctx,
		`SELECT column_default FROM information_schema.columns WHERE table_name = 'games' AND column_name = 'source'`).Scan(&def); err != nil {
		t.Fatal(err)
	}
	if def != "'room'::text" {
		t.Fatalf("games.source default = %q", def)
	}
	if !exists(`SELECT count(*) FROM pg_constraint WHERE conrelid = 'games'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%source%queue%'`) {
		t.Fatal("games.source CHECK missing")
	}
	hasReports := func() bool {
		return exists(`SELECT count(*) FROM information_schema.tables WHERE table_name = 'reports'`)
	}
	if !hasReports() || !hasIndex("reports_open_once") || !hasIndex("reports_status_created_idx") {
		t.Fatal("reports table or indexes missing after Up")
	}
	if _, err := p.DownTo(ctx, 5); err != nil {
		t.Fatalf("down to 5: %v", err)
	}
	if hasReports() {
		t.Fatal("reports table remains after Down")
	}
	if hasSource() || hasIndex("games_live_idx") || hasIndex("rating_changes_user_created_idx") {
		t.Fatal("00006 objects remain after Down")
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
	if !hasSource() || !hasIndex("games_live_idx") {
		t.Fatal("00006 objects missing after re-Up")
	}
}

func TestMigration00007(t *testing.T) {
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
	count := func(q string) int {
		var n int
		if err := env.Pool.QueryRow(ctx, q).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	present := func() bool {
		return count(`SELECT count(*) FROM information_schema.tables WHERE table_name IN ('admin_audit_log','bans')`) == 2 &&
			count(`SELECT count(*) FROM information_schema.columns WHERE (table_name = 'rating_changes' AND column_name = 'annulled_at') OR (table_name = 'reports' AND column_name = 'note')`) == 2 &&
			count(`SELECT count(*) FROM pg_indexes WHERE indexname IN ('games_created_idx','reports_target_created_idx','users_created_idx','progression_outbox_created_idx')`) == 4
	}
	if !present() {
		t.Fatal("00007 objects missing after Up")
	}
	if _, err := p.DownTo(ctx, 6); err != nil {
		t.Fatalf("down to 6: %v", err)
	}
	if count(`SELECT count(*) FROM information_schema.tables WHERE table_name IN ('admin_audit_log','bans')`) != 0 ||
		count(`SELECT count(*) FROM information_schema.columns WHERE column_name IN ('annulled_at','note') AND table_name IN ('rating_changes','reports')`) != 0 ||
		count(`SELECT count(*) FROM pg_indexes WHERE indexname IN ('games_created_idx','reports_target_created_idx','users_created_idx','progression_outbox_created_idx')`) != 0 {
		t.Fatal("00007 objects remain after Down")
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
	if !present() {
		t.Fatal("00007 objects missing after re-Up")
	}
}

func TestMigration00008(t *testing.T) {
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
	count := func(q string) int {
		var n int
		if err := env.Pool.QueryRow(ctx, q).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	present := func() bool {
		return count(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'rating_changes' AND column_name = 'superseded_at'`) == 1 &&
			count(`SELECT count(*) FROM pg_indexes WHERE indexname = 'point_transactions_ref_idx'`) == 1
	}
	if !present() {
		t.Fatal("00008 objects missing after Up")
	}
	if _, err := p.DownTo(ctx, 7); err != nil {
		t.Fatalf("down to 7: %v", err)
	}
	if count(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'rating_changes' AND column_name = 'superseded_at'`) != 0 ||
		count(`SELECT count(*) FROM pg_indexes WHERE indexname = 'point_transactions_ref_idx'`) != 0 {
		t.Fatal("00008 objects remain after Down")
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
	if !present() {
		t.Fatal("00008 objects missing after re-Up")
	}
}

func TestMigration00009(t *testing.T) {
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
	count := func(q string) int {
		var n int
		if err := env.Pool.QueryRow(ctx, q).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	present := func() bool {
		return count(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'deleted_at'`) == 1 &&
			count(`SELECT count(*) FROM pg_indexes WHERE indexname = 'users_deleted_idx'`) == 1
	}
	if !present() {
		t.Fatal("00009 objects missing after Up")
	}
	if _, err := p.DownTo(ctx, 8); err != nil {
		t.Fatalf("down to 8: %v", err)
	}
	if count(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'deleted_at'`) != 0 ||
		count(`SELECT count(*) FROM pg_indexes WHERE indexname = 'users_deleted_idx'`) != 0 {
		t.Fatal("00009 objects remain after Down")
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
	if !present() {
		t.Fatal("00009 objects missing after re-Up")
	}
}

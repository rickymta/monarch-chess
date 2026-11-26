package testenv_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"monarch/backend/db/migrations"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func TestMigrationsUpDownUp(t *testing.T) {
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
	// The cloned DB is already fully migrated; cycle it down and back up.
	if _, err := p.DownTo(ctx, 0); err != nil {
		t.Fatalf("down: %v", err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up: %v", err)
	}
}

func TestUserRoundTrip(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()

	id := uuid.Must(uuid.NewV7())
	params := store.CreateUserParams{
		ID:           pgtype.UUID{Bytes: id, Valid: true},
		Email:        "a@b.vn",
		PasswordHash: pgtype.Text{String: "hash", Valid: true},
		DisplayName:  "Alice",
		Role:         "player",
		Avatar:       "pawn",
	}
	if _, err := env.Queries.CreateUser(ctx, params); err != nil {
		t.Fatalf("create: %v", err)
	}

	got, err := env.Queries.GetUserByEmail(ctx, "A@B.VN")
	if err != nil {
		t.Fatalf("get by email: %v", err)
	}
	if got.ID.Bytes != id {
		t.Fatalf("id = %v, want %v", got.ID.Bytes, id)
	}

	params.ID = pgtype.UUID{Bytes: uuid.Must(uuid.NewV7()), Valid: true}
	params.DisplayName = "Other"
	_, err = env.Queries.CreateUser(ctx, params)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23505" || pgErr.ConstraintName != "users_email_key" {
		t.Fatalf("duplicate email err = %v, want 23505 users_email_key", err)
	}
}

func TestCatalogSeeded(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	var n int
	if err := env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM catalog_items`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n == 0 {
		t.Fatal("catalog_items is empty; template DB was not seeded")
	}
}

func TestRedisIndexExclusive(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	// More parallel subtests than Redis DB indices: sharing would let one
	// test's FLUSHDB wipe another's key.
	for i := 0; i < 40; i++ {
		t.Run(fmt.Sprintf("p%d", i), func(t *testing.T) {
			t.Parallel()
			env := testenv.New(t)
			ctx := context.Background()
			key := fmt.Sprintf("k%d", i)
			if err := env.Redis.Set(ctx, key, "v", 0).Err(); err != nil {
				t.Fatal(err)
			}
			time.Sleep(150 * time.Millisecond)
			if v, err := env.Redis.Get(ctx, key).Result(); err != nil || v != "v" {
				t.Fatalf("key lost: %q %v", v, err)
			}
			if n, _ := env.Redis.DBSize(ctx).Result(); n != 1 {
				t.Fatalf("dbsize = %d, want 1 (index shared)", n)
			}
		})
	}
}

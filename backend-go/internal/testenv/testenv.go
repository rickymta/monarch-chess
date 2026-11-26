// Package testenv provides a shared Postgres + Redis integration-test
// environment backed by testcontainers.
//
// One container pair is started lazily per test binary. Postgres holds a
// fully migrated and catalog-seeded template database (monarch_tpl); every
// call to New clones it into a fresh database.
package testenv

import (
	"context"
	"database/sql"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib" // registers the "pgx" database/sql driver
	"github.com/pressly/goose/v3"
	"github.com/redis/go-redis/v9"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	tcredis "github.com/testcontainers/testcontainers-go/modules/redis"

	"monarch/backend/db/assetseed"
	"monarch/backend/db/migrations"
	"monarch/backend/internal/store"
)

const (
	templateDB = "monarch_tpl"
	redisDBs   = 16 // default number of logical Redis databases
)

// Env is a per-test environment with its own database and Redis DB index.
type Env struct {
	Pool    *pgxpool.Pool
	Queries *store.Queries
	Redis   *redis.Client
}

type shared struct {
	pgAdminDSN string // connection string to the "postgres" maintenance DB
	pgBaseURL  string // host/port part used to build per-test DSNs
	redisAddr  string
}

var (
	once      sync.Once
	sharedEnv shared
	sharedErr error
	dbSeq     atomic.Int64
	// redisFree hands out Redis DB indices; a test holds one exclusively until cleanup.
	redisFree = newRedisPool()
)

func newRedisPool() chan int {
	ch := make(chan int, redisDBs)
	for i := 0; i < redisDBs; i++ {
		ch <- i
	}
	return ch
}

// New returns an isolated Env. It skips under -short and fails the test if
// Docker is unavailable.
func New(t *testing.T) *Env {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	once.Do(func() { sharedEnv, sharedErr = start(context.Background()) })
	if sharedErr != nil {
		t.Fatalf("testenv: %v", sharedErr)
	}
	ctx := context.Background()

	// Postgres: clone the template into a fresh database.
	name := fmt.Sprintf("t_%d", dbSeq.Add(1))
	admin, err := pgx.Connect(ctx, sharedEnv.pgAdminDSN)
	if err != nil {
		t.Fatalf("testenv: connect admin: %v", err)
	}
	defer admin.Close(ctx)
	if _, err := admin.Exec(ctx, fmt.Sprintf(`CREATE DATABASE %q TEMPLATE %q`, name, templateDB)); err != nil {
		t.Fatalf("testenv: create database: %v", err)
	}
	pool, err := pgxpool.New(ctx, fmt.Sprintf("%s/%s?sslmode=disable", sharedEnv.pgBaseURL, name))
	if err != nil {
		t.Fatalf("testenv: pool: %v", err)
	}

	// Redis: dedicated DB index, flushed before and after the test.
	// Blocks while all indices are in use by other running tests.
	redisIdx := <-redisFree
	rdb := redis.NewClient(&redis.Options{Addr: sharedEnv.redisAddr, DB: redisIdx})
	if err := rdb.FlushDB(ctx).Err(); err != nil {
		redisFree <- redisIdx
		t.Fatalf("testenv: flush redis: %v", err)
	}

	t.Cleanup(func() {
		ctx := context.Background()
		_ = rdb.FlushDB(ctx).Err()
		_ = rdb.Close()
		redisFree <- redisIdx // release only after the DB is flushed
		pool.Close()
		if c, err := pgx.Connect(ctx, sharedEnv.pgAdminDSN); err == nil {
			_, _ = c.Exec(ctx, fmt.Sprintf(`DROP DATABASE IF EXISTS %q WITH (FORCE)`, name))
			_ = c.Close(ctx)
		}
	})

	return &Env{Pool: pool, Queries: store.New(pool), Redis: rdb}
}

// start launches the containers and prepares the template database. The
// containers are reaped by testcontainers' Ryuk when the test binary exits.
func start(ctx context.Context) (shared, error) {
	var s shared

	pg, err := tcpostgres.Run(ctx, "postgres:17-alpine",
		tcpostgres.WithDatabase("postgres"),
		tcpostgres.WithUsername("monarch"),
		tcpostgres.WithPassword("monarch"),
		tcpostgres.BasicWaitStrategies(),
	)
	if err != nil {
		return s, fmt.Errorf("start postgres: %w", err)
	}
	host, err := pg.Host(ctx)
	if err != nil {
		return s, err
	}
	port, err := pg.MappedPort(ctx, "5432/tcp")
	if err != nil {
		return s, err
	}
	s.pgBaseURL = fmt.Sprintf("postgres://monarch:monarch@%s:%s", host, port.Port())
	s.pgAdminDSN = s.pgBaseURL + "/postgres?sslmode=disable"

	if err := buildTemplate(ctx, s); err != nil {
		return s, fmt.Errorf("template db: %w", err)
	}

	rc, err := tcredis.Run(ctx, "redis:7-alpine")
	if err != nil {
		return s, fmt.Errorf("start redis: %w", err)
	}
	s.redisAddr, err = rc.Endpoint(ctx, "")
	if err != nil {
		return s, err
	}
	return s, nil
}

// buildTemplate creates monarch_tpl, migrates it and seeds the asset catalog.
func buildTemplate(ctx context.Context, s shared) error {
	admin, err := pgx.Connect(ctx, s.pgAdminDSN)
	if err != nil {
		return err
	}
	defer admin.Close(ctx)
	if _, err := admin.Exec(ctx, fmt.Sprintf(`CREATE DATABASE %q`, templateDB)); err != nil {
		return err
	}

	db, err := sql.Open("pgx", fmt.Sprintf("%s/%s?sslmode=disable", s.pgBaseURL, templateDB))
	if err != nil {
		return err
	}
	// Close before cloning: CREATE DATABASE ... TEMPLATE needs no open sessions.
	defer db.Close()

	p, err := goose.NewProvider(goose.DialectPostgres, db, migrations.FS)
	if err != nil {
		return err
	}
	if _, err := p.Up(ctx); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	if err := assetseed.Apply(ctx, db); err != nil {
		return fmt.Errorf("seed: %w", err)
	}
	return nil
}

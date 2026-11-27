package points_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/points"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func newUser(t *testing.T, env *testenv.Env) uuid.UUID {
	t.Helper()
	id, _ := uuid.NewV7()
	_, err := env.Queries.CreateUser(context.Background(), store.CreateUserParams{
		ID: pgtype.UUID{Bytes: id, Valid: true}, Email: id.String() + "@x.test",
		DisplayName: "p", Role: "player", Avatar: "pawn",
	})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func award(t *testing.T, env *testenv.Env, u uuid.UUID, s settings.Snapshot, now time.Time) (int64, int64) {
	t.Helper()
	g, _ := uuid.NewV7()
	a, b, err := points.AwardWin(context.Background(), env.Queries, u, g, s, now)
	if err != nil {
		t.Fatal(err)
	}
	return a, b
}

func ledgerCount(t *testing.T, env *testenv.Env, u uuid.UUID) int {
	t.Helper()
	var n int
	if err := env.Pool.QueryRow(context.Background(),
		`SELECT count(*) FROM point_transactions WHERE user_id=$1`, u).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestAwardWinDailyCap(t *testing.T) {
	env := testenv.New(t)
	u := newUser(t, env)
	s := settings.Defaults()
	now := time.Date(2026, 3, 1, 5, 0, 0, 0, time.UTC)
	for i := 0; i < 10; i++ {
		if a, _ := award(t, env, u, s, now); a != 10 {
			t.Fatalf("award %d = %d", i, a)
		}
	}
	a, bal := award(t, env, u, s, now)
	if a != 0 || bal != 100 {
		t.Fatalf("11th: awarded %d balance %d", a, bal)
	}
	if n := ledgerCount(t, env, u); n != 10 {
		t.Fatalf("ledger rows = %d, want 10", n)
	}
}

func TestAwardWinPartialCap(t *testing.T) {
	env := testenv.New(t)
	u := newUser(t, env)
	s := settings.Defaults()
	s.DailyWinPointsCap = 15
	now := time.Date(2026, 3, 1, 5, 0, 0, 0, time.UTC)
	for i, want := range []int64{10, 5, 0} {
		if a, _ := award(t, env, u, s, now); a != want {
			t.Fatalf("award %d = %d, want %d", i, a, want)
		}
	}
	if n := ledgerCount(t, env, u); n != 2 {
		t.Fatalf("ledger rows = %d", n)
	}
}

func TestAwardWinVNDayBoundary(t *testing.T) {
	env := testenv.New(t)
	u := newUser(t, env)
	s := settings.Defaults()
	s.DailyWinPointsCap = 10
	before := time.Date(2026, 3, 1, 16, 59, 59, 0, time.UTC)
	after := time.Date(2026, 3, 1, 17, 0, 0, 0, time.UTC)
	if a, _ := award(t, env, u, s, before); a != 10 {
		t.Fatalf("before boundary = %d", a)
	}
	if a, _ := award(t, env, u, s, before); a != 0 {
		t.Fatalf("same VN day should be capped, got %d", a)
	}
	if a, _ := award(t, env, u, s, after); a != 10 {
		t.Fatalf("next VN day = %d", a)
	}
	if got, want := points.DayStartVN(after), after; !got.Equal(want) {
		t.Fatalf("DayStartVN = %v, want %v", got, want)
	}
	if got, want := points.DayStartVN(before), time.Date(2026, 2, 28, 17, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("DayStartVN = %v, want %v", got, want)
	}
}

func TestAwardWinConcurrentRespectsCap(t *testing.T) {
	env := testenv.New(t)
	u := newUser(t, env)
	s := settings.Defaults()
	s.DailyWinPointsCap = 30
	now := time.Date(2026, 3, 1, 5, 0, 0, 0, time.UTC)
	ctx := context.Background()
	res := make(chan int64, 8)
	for i := 0; i < 8; i++ {
		go func() {
			tx, err := env.Pool.Begin(ctx)
			if err != nil {
				t.Error(err)
				res <- 0
				return
			}
			defer tx.Rollback(ctx)
			g, _ := uuid.NewV7()
			a, _, err := points.AwardWin(ctx, env.Queries.WithTx(tx), u, g, s, now)
			if err != nil {
				t.Error(err)
			}
			if err := tx.Commit(ctx); err != nil {
				t.Error(err)
			}
			res <- a
		}()
	}
	var sum int64
	for i := 0; i < 8; i++ {
		sum += <-res
	}
	if sum != 30 {
		t.Fatalf("total awarded = %d, want 30", sum)
	}
}

func TestApplyBalanceMatchesLedger(t *testing.T) {
	env := testenv.New(t)
	u := newUser(t, env)
	ctx := context.Background()
	now := time.Now().UTC()
	var last int64
	for _, d := range []int64{50, -20, 7, -3, 100} {
		b, err := points.Apply(ctx, env.Queries, points.Entry{
			UserID: u, Delta: d, Reason: points.ReasonAdminAdjust, Now: now,
		})
		if err != nil {
			t.Fatal(err)
		}
		last = b
	}
	var bal, sum int64
	if err := env.Pool.QueryRow(ctx, `SELECT points FROM users WHERE id=$1`, u).Scan(&bal); err != nil {
		t.Fatal(err)
	}
	if err := env.Pool.QueryRow(ctx, `SELECT sum(delta) FROM point_transactions WHERE user_id=$1`, u).Scan(&sum); err != nil {
		t.Fatal(err)
	}
	if bal != sum || bal != 134 || last != 134 {
		t.Fatalf("balance %d ledger %d last %d", bal, sum, last)
	}
}

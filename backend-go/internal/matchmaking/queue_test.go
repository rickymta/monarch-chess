package matchmaking_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"monarch/backend/internal/matchmaking"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/testenv"
)

var t0 = time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)

func blitz(inc uint32) matchmaking.Pool {
	return matchmaking.Pool{TC: settings.TimeControl{InitialSeconds: 300, IncrementSeconds: inc}}
}

func TestPoolKeyRoundTrip(t *testing.T) {
	p := matchmaking.Pool{TC: settings.TimeControl{InitialSeconds: 180, IncrementSeconds: 2}, Rated: true}
	if p.Key() != "180+2:r" {
		t.Fatalf("key = %q", p.Key())
	}
	got, ok := matchmaking.ParsePool("180+2:r")
	if !ok || got != p {
		t.Fatalf("parse = %+v %v", got, ok)
	}
	if got, ok := matchmaking.ParsePool("300+0:c"); !ok || got.Rated || got.TC.InitialSeconds != 300 {
		t.Fatalf("parse casual = %+v %v", got, ok)
	}
	for _, bad := range []string{"", "300+0", "300+0:x", "a+b:c", "300:c"} {
		if _, ok := matchmaking.ParsePool(bad); ok {
			t.Fatalf("ParsePool(%q) accepted", bad)
		}
	}
}

func TestClaimIsAtomic(t *testing.T) {
	env := testenv.New(t)
	q := matchmaking.NewQueue(env.Redis)
	ctx := context.Background()
	a, b, c := uuid.New(), uuid.New(), uuid.New()
	pool := blitz(0)
	for _, id := range []uuid.UUID{a, b, c} {
		if _, err := q.Join(ctx, id, pool, 1200, t0); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	results := make([]bool, 2)
	for i := range results {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := q.Claim(ctx, pool, a, b)
			if err != nil {
				t.Error(err)
			}
			results[i] = ok
		}()
	}
	wg.Wait()
	if results[0] == results[1] {
		t.Fatalf("claim results = %v, want exactly one true", results)
	}
	if n, _ := q.Size(ctx, pool); n != 1 {
		t.Fatalf("size = %d, want 1", n)
	}
	if _, _, ok, _ := q.Get(ctx, a); ok {
		t.Fatal("claimed user still has a hash")
	}

	// A claim fails once one side has left.
	d := uuid.New()
	_, _ = q.Join(ctx, d, pool, 1200, t0)
	if left, err := q.Leave(ctx, d); err != nil || !left {
		t.Fatalf("leave = %v %v", left, err)
	}
	ok, err := q.Claim(ctx, pool, c, d)
	if err != nil || ok {
		t.Fatalf("claim after leave = %v %v, want false", ok, err)
	}
	if n, _ := q.Size(ctx, pool); n != 1 {
		t.Fatalf("failed claim removed someone: size = %d", n)
	}
}

func TestQueueJoinSwitchLeaveClearRequeue(t *testing.T) {
	env := testenv.New(t)
	q := matchmaking.NewQueue(env.Redis)
	ctx := context.Background()
	u := uuid.New()
	e1, err := q.Join(ctx, u, blitz(0), 1300, t0)
	if err != nil {
		t.Fatal(err)
	}
	// Same pool keeps joined_ms.
	e2, _ := q.Join(ctx, u, blitz(0), 1300, t0.Add(time.Minute))
	if !e2.JoinedAt.Equal(e1.JoinedAt) {
		t.Fatalf("rejoin changed joined_at: %v vs %v", e2.JoinedAt, e1.JoinedAt)
	}
	// Different pool moves.
	e3, _ := q.Join(ctx, u, blitz(3), 1300, t0.Add(time.Minute))
	if !e3.JoinedAt.Equal(t0.Add(time.Minute)) {
		t.Fatalf("switch joined_at = %v", e3.JoinedAt)
	}
	if n, _ := q.Size(ctx, blitz(0)); n != 0 {
		t.Fatalf("old pool size = %d", n)
	}
	pool, e, ok, _ := q.Get(ctx, u)
	if !ok || pool != blitz(3) || e.Rating != 1300 || e.UserID != u {
		t.Fatalf("get = %+v %+v %v", pool, e, ok)
	}
	pools, _ := q.Pools(ctx)
	if len(pools) != 1 || pools[0] != blitz(3) {
		t.Fatalf("pools = %+v", pools)
	}
	list, _ := q.List(ctx, blitz(3))
	if len(list) != 1 || list[0].UserID != u || list[0].Rating != 1300 {
		t.Fatalf("list = %+v", list)
	}
	if _, err := q.Requeue(ctx, blitz(3), matchmaking.Entry{UserID: uuid.New(), Rating: 1000, JoinedAt: t0}); err != nil {
		t.Fatal(err)
	}
	if n, _ := q.Size(ctx, blitz(3)); n != 2 {
		t.Fatalf("size after requeue = %d", n)
	}
	gone, err := q.Clear(ctx)
	if err != nil || len(gone) != 2 {
		t.Fatalf("clear = %v %v", gone, err)
	}
	if pools, _ := q.Pools(ctx); len(pools) != 0 {
		t.Fatalf("pools after clear = %+v", pools)
	}
	if left, _ := q.Leave(ctx, u); left {
		t.Fatal("leave after clear reported true")
	}
}

func TestRequeueGuardsAndClaimSelf(t *testing.T) {
	env := testenv.New(t)
	q := matchmaking.NewQueue(env.Redis)
	ctx := context.Background()
	u := uuid.New()
	e := matchmaking.Entry{UserID: u, Rating: 1100, JoinedAt: t0}
	if ok, err := q.Requeue(ctx, blitz(0), e); err != nil || !ok {
		t.Fatalf("requeue = %v %v", ok, err)
	}
	if _, got, _, _ := q.Get(ctx, u); !got.JoinedAt.Equal(t0) || got.Rating != 1100 {
		t.Fatalf("entry = %+v", got)
	}
	// Already queued (even in another pool): no change.
	if ok, _ := q.Requeue(ctx, blitz(3), e); ok {
		t.Fatal("requeue of a queued user returned true")
	}
	if pool, _, _, _ := q.Get(ctx, u); pool != blitz(0) {
		t.Fatalf("pool changed to %v", pool)
	}
	if n, _ := q.Size(ctx, blitz(3)); n != 0 {
		t.Fatalf("other pool size = %d", n)
	}
	if ok, _ := q.Claim(ctx, blitz(0), u, u); ok {
		t.Fatal("Claim(a,a) returned true")
	}
	if n, _ := q.Size(ctx, blitz(0)); n != 1 {
		t.Fatalf("size after Claim(a,a) = %d", n)
	}
}

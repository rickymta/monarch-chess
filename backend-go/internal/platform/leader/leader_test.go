package leader_test

import (
	"context"
	"testing"
	"time"

	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/testenv"
)

func TestLeaderSingleHolder(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()
	a := leader.New(env.Redis, "leader:test", 5*time.Second)
	b := leader.New(env.Redis, "leader:test", 5*time.Second)
	got := func(l *leader.Lock) bool {
		ok, err := l.Acquire(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if !got(a) || got(b) {
		t.Fatal("expected only the first lock to acquire")
	}
	if !got(a) || got(b) {
		t.Fatal("holder must stay the leader on re-acquire")
	}
}

func TestLeaderTakeoverAfterTTL(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()
	a := leader.New(env.Redis, "leader:test", 300*time.Millisecond)
	b := leader.New(env.Redis, "leader:test", 300*time.Millisecond)
	if ok, err := a.Acquire(ctx); err != nil || !ok {
		t.Fatalf("a acquire = %v, %v", ok, err)
	}
	deadline := time.Now().Add(time.Second)
	for {
		ok, err := b.Acquire(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("b never took over")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err := a.Release(ctx); err != nil {
		t.Fatal(err)
	}
	if ok, err := b.Acquire(ctx); err != nil || !ok {
		t.Fatalf("b lost the lock after a's release: %v, %v", ok, err)
	}
	if ok, _ := a.Acquire(ctx); ok {
		t.Fatal("a must not acquire while b holds")
	}
}

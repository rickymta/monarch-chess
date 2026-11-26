package ratelimit_test

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"

	"monarch/backend/internal/ratelimit"
	"monarch/backend/internal/testenv"
)

func discardLog() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func TestGCRA(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	l := ratelimit.NewLimiter(env.Redis, discardLog())
	rule := ratelimit.Rule{Name: "test", Limit: 3, Window: time.Minute}
	ctx := context.Background()
	for i := 1; i <= 3; i++ {
		if ok, _ := l.Allow(ctx, rule, "s"); !ok {
			t.Fatalf("request %d blocked", i)
		}
	}
	ok, retry := l.Allow(ctx, rule, "s")
	if ok {
		t.Fatal("4th request allowed")
	}
	if retry < time.Second || retry > 20*time.Second {
		t.Fatalf("retryAfter = %v, want 1s..20s", retry)
	}
	if ok, _ := l.Allow(ctx, rule, "other"); !ok {
		t.Fatal("independent subject blocked")
	}
}

func TestRedisDownAllows(t *testing.T) {
	rdb := redis.NewClient(&redis.Options{Addr: "127.0.0.1:1", DialTimeout: 100 * time.Millisecond, MaxRetries: -1})
	t.Cleanup(func() { _ = rdb.Close() })
	l := ratelimit.NewLimiter(rdb, discardLog())
	if ok, _ := l.Allow(context.Background(), ratelimit.Rule{Name: "x", Limit: 1, Window: time.Minute}, "s"); !ok {
		t.Fatal("must fail open when Redis is down")
	}
}

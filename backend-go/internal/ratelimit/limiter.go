// Package ratelimit throttles callers with GCRA counters kept in Redis.
package ratelimit

import (
	"context"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"
)

// Rule is one named limit: Limit requests per Window.
type Rule struct {
	Name   string
	Limit  int
	Window time.Duration
}

// gcra implements the generic cell rate algorithm atomically. The emission
// interval is window/limit and the burst allowance is the whole window, so up
// to limit requests pass at once and then one per interval. The key stores the
// theoretical arrival time (ms) and expires with the window.
// KEYS[1]=key ARGV[1]=limit ARGV[2]=window ms. Returns {allowed, retry_ms}.
var gcra = redis.NewScript(`
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local interval = window / limit
local tat = tonumber(redis.call('GET', KEYS[1]))
if not tat or tat < now then tat = now end
local new_tat = tat + interval
local wait = new_tat - now - window
if wait > 0 then
  return {0, math.ceil(wait)}
end
redis.call('SET', KEYS[1], string.format('%.0f', new_tat), 'PX', math.ceil(window))
return {1, 0}
`)

// Limiter applies Rules against Redis.
type Limiter struct {
	rdb *redis.Client
	log *slog.Logger
}

// NewLimiter returns a Limiter. A nil log uses slog.Default.
func NewLimiter(rdb *redis.Client, log *slog.Logger) *Limiter {
	if log == nil {
		log = slog.Default()
	}
	return &Limiter{rdb: rdb, log: log}
}

// Allow counts one request of subject against rule. It fails open: when Redis
// is unreachable the request is allowed and a warning is logged.
func (l *Limiter) Allow(ctx context.Context, rule Rule, subject string) (ok bool, retryAfter time.Duration) {
	key := "rl:" + rule.Name + ":" + subject
	res, err := gcra.Run(ctx, l.rdb, []string{key}, rule.Limit, rule.Window.Milliseconds()).Int64Slice()
	if err != nil || len(res) != 2 {
		l.log.Warn("rate limiter unavailable, allowing request", "rule", rule.Name, "err", err)
		return true, 0
	}
	if res[0] == 1 {
		return true, 0
	}
	return false, time.Duration(res[1]) * time.Millisecond
}

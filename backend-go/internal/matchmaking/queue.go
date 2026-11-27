package matchmaking

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"google.golang.org/protobuf/types/known/timestamppb"
	monarchv1 "monarch/backend/gen/monarch/v1"

	"monarch/backend/internal/settings"
)

// Redis layout:
//
//	mm:q:{initial}+{inc}:{r|c}  ZSET  member = user id, score = Elo
//	mm:u:{id}                   HASH  {pool, rating, joined_ms}
//	mm:pools                    SET   pool keys that currently hold players
//
// Every mutation is one Lua script so the three keys never disagree. Times
// come from the Go clock (ARGV), never from Redis.
const (
	queuePrefix = "mm:q:"
	userPrefix  = "mm:u:"
	poolsKey    = "mm:pools"
)

// Pool is one matchmaking queue: a time control plus rated or casual.
type Pool struct {
	TC    settings.TimeControl
	Rated bool
}

// Key renders the pool as "{initial}+{inc}:{r|c}".
func (p Pool) Key() string {
	kind := "c"
	if p.Rated {
		kind = "r"
	}
	return fmt.Sprintf("%d+%d:%s", p.TC.InitialSeconds, p.TC.IncrementSeconds, kind)
}

// ParsePool is the inverse of Key.
func ParsePool(s string) (Pool, bool) {
	tc, kind, ok := strings.Cut(s, ":")
	if !ok || (kind != "r" && kind != "c") {
		return Pool{}, false
	}
	a, b, ok := strings.Cut(tc, "+")
	if !ok {
		return Pool{}, false
	}
	initial, err1 := strconv.ParseUint(a, 10, 32)
	inc, err2 := strconv.ParseUint(b, 10, 32)
	if err1 != nil || err2 != nil {
		return Pool{}, false
	}
	return Pool{TC: settings.TimeControl{InitialSeconds: uint32(initial), IncrementSeconds: uint32(inc)}, Rated: kind == "r"}, true
}

// Entry is one waiting player.
type Entry struct {
	UserID   uuid.UUID
	Rating   int
	JoinedAt time.Time
}

// Queue is the Redis-backed matchmaking queue.
type Queue struct{ rdb *redis.Client }

// NewQueue returns a Queue on rdb.
func NewQueue(rdb *redis.Client) *Queue { return &Queue{rdb: rdb} }

// KEYS[1]=mm:u:id KEYS[2]=mm:pools ARGV: id, pool, rating, joined_ms, keep
// (keep=1 retains joined_ms when re-joining the same pool). Returns joined_ms.
var joinScript = redis.NewScript(`
local old = redis.call('HGET', KEYS[1], 'pool')
local joined = ARGV[4]
if old then
  if old == ARGV[2] and ARGV[5] == '1' then
    joined = redis.call('HGET', KEYS[1], 'joined_ms')
  end
  if old ~= ARGV[2] then
    redis.call('ZREM', 'mm:q:' .. old, ARGV[1])
    if redis.call('ZCARD', 'mm:q:' .. old) == 0 then redis.call('SREM', KEYS[2], old) end
  end
end
redis.call('ZADD', 'mm:q:' .. ARGV[2], ARGV[3], ARGV[1])
redis.call('HSET', KEYS[1], 'pool', ARGV[2], 'rating', ARGV[3], 'joined_ms', joined)
redis.call('SADD', KEYS[2], ARGV[2])
return joined
`)

// KEYS[1]=mm:u:id KEYS[2]=mm:pools ARGV: id. Returns 1 when the user was queued.
var leaveScript = redis.NewScript(`
local pool = redis.call('HGET', KEYS[1], 'pool')
if not pool then return 0 end
redis.call('ZREM', 'mm:q:' .. pool, ARGV[1])
redis.call('DEL', KEYS[1])
if redis.call('ZCARD', 'mm:q:' .. pool) == 0 then redis.call('SREM', KEYS[2], pool) end
return 1
`)

// KEYS[1]=mm:u:id KEYS[2]=mm:pools ARGV: id, pool, rating, joined_ms.
// Re-adds the user only when they are not queued anywhere; returns 1 if added.
var requeueScript = redis.NewScript(`
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('ZADD', 'mm:q:' .. ARGV[2], ARGV[3], ARGV[1])
redis.call('HSET', KEYS[1], 'pool', ARGV[2], 'rating', ARGV[3], 'joined_ms', ARGV[4])
redis.call('SADD', KEYS[2], ARGV[2])
return 1
`)

// KEYS[1]=mm:q:pool KEYS[2]=mm:u:a KEYS[3]=mm:u:b KEYS[4]=mm:pools
// ARGV: a, b, pool. Removes both only when both still sit in pool.
var claimScript = redis.NewScript(`
if redis.call('HGET', KEYS[2], 'pool') ~= ARGV[3] or redis.call('HGET', KEYS[3], 'pool') ~= ARGV[3] then
  return 0
end
redis.call('ZREM', KEYS[1], ARGV[1], ARGV[2])
redis.call('DEL', KEYS[2], KEYS[3])
if redis.call('ZCARD', KEYS[1]) == 0 then redis.call('SREM', KEYS[4], ARGV[3]) end
return 1
`)

// KEYS[1]=mm:q:pool. Returns {id, score, joined_ms, ...}.
var listScript = redis.NewScript(`
local rows = redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES')
local out = {}
for i = 1, #rows, 2 do
  out[#out + 1] = rows[i]
  out[#out + 1] = rows[i + 1]
  out[#out + 1] = redis.call('HGET', 'mm:u:' .. rows[i], 'joined_ms') or '0'
end
return out
`)

// KEYS[1]=mm:pools. Removes every pool and returns the removed user ids.
var clearScript = redis.NewScript(`
local gone = {}
for _, pool in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  for _, id in ipairs(redis.call('ZRANGE', 'mm:q:' .. pool, 0, -1)) do
    redis.call('DEL', 'mm:u:' .. id)
    gone[#gone + 1] = id
  end
  redis.call('DEL', 'mm:q:' .. pool)
end
redis.call('DEL', KEYS[1])
return gone
`)

func userKey(id uuid.UUID) string { return userPrefix + id.String() }

func (p Pool) redisKey() string { return queuePrefix + p.Key() }

// Join puts userID into pool, moving them out of any other pool. Re-joining
// the same pool keeps the original join time.
func (q *Queue) Join(ctx context.Context, userID uuid.UUID, pool Pool, rating int, now time.Time) (Entry, error) {
	return q.join(ctx, userID, pool, rating, now, "1")
}

// Requeue puts e back into pool with its original JoinedAt. It changes nothing
// (and reports false) when the user is queued anywhere already.
func (q *Queue) Requeue(ctx context.Context, pool Pool, e Entry) (bool, error) {
	n, err := requeueScript.Run(ctx, q.rdb, []string{userKey(e.UserID), poolsKey},
		e.UserID.String(), pool.Key(), e.Rating, e.JoinedAt.UnixMilli()).Int()
	return n == 1, err
}

func (q *Queue) join(ctx context.Context, userID uuid.UUID, pool Pool, rating int, at time.Time, keep string) (Entry, error) {
	res, err := joinScript.Run(ctx, q.rdb, []string{userKey(userID), poolsKey},
		userID.String(), pool.Key(), rating, at.UnixMilli(), keep).Text()
	if err != nil {
		return Entry{}, err
	}
	ms, err := strconv.ParseInt(res, 10, 64)
	if err != nil {
		return Entry{}, fmt.Errorf("matchmaking: joined_ms %q: %w", res, err)
	}
	return Entry{UserID: userID, Rating: rating, JoinedAt: time.UnixMilli(ms).UTC()}, nil
}

// Leave removes userID from the queue; it reports whether they were queued.
func (q *Queue) Leave(ctx context.Context, userID uuid.UUID) (bool, error) {
	n, err := leaveScript.Run(ctx, q.rdb, []string{userKey(userID), poolsKey}, userID.String()).Int()
	return n == 1, err
}

// Get returns the caller's pool and entry; ok is false when not queued.
func (q *Queue) Get(ctx context.Context, userID uuid.UUID) (Pool, Entry, bool, error) {
	vals, err := q.rdb.HMGet(ctx, userKey(userID), "pool", "rating", "joined_ms").Result()
	if err != nil {
		return Pool{}, Entry{}, false, err
	}
	ps, ok := vals[0].(string)
	if !ok {
		return Pool{}, Entry{}, false, nil
	}
	pool, ok := ParsePool(ps)
	if !ok {
		return Pool{}, Entry{}, false, fmt.Errorf("matchmaking: bad pool %q", ps)
	}
	rating, err1 := strconv.Atoi(str(vals[1]))
	ms, err2 := strconv.ParseInt(str(vals[2]), 10, 64)
	if err := errors.Join(err1, err2); err != nil {
		return Pool{}, Entry{}, false, fmt.Errorf("matchmaking: bad entry: %w", err)
	}
	return pool, Entry{UserID: userID, Rating: rating, JoinedAt: time.UnixMilli(ms).UTC()}, true, nil
}

func str(v any) string { s, _ := v.(string); return s }

// List returns every entry of pool, lowest Elo first.
func (q *Queue) List(ctx context.Context, pool Pool) ([]Entry, error) {
	raw, err := listScript.Run(ctx, q.rdb, []string{pool.redisKey()}).StringSlice()
	if err != nil {
		return nil, err
	}
	out := make([]Entry, 0, len(raw)/3)
	for i := 0; i+2 < len(raw); i += 3 {
		id, err := uuid.Parse(raw[i])
		if err != nil {
			continue
		}
		score, err1 := strconv.ParseFloat(raw[i+1], 64)
		ms, err2 := strconv.ParseInt(raw[i+2], 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		out = append(out, Entry{UserID: id, Rating: int(score), JoinedAt: time.UnixMilli(ms).UTC()})
	}
	return out, nil
}

// Size returns how many players wait in pool.
func (q *Queue) Size(ctx context.Context, pool Pool) (int, error) {
	n, err := q.rdb.ZCard(ctx, pool.redisKey()).Result()
	return int(n), err
}

// Pools returns the pools that currently hold players.
func (q *Queue) Pools(ctx context.Context) ([]Pool, error) {
	keys, err := q.rdb.SMembers(ctx, poolsKey).Result()
	if err != nil {
		return nil, err
	}
	out := make([]Pool, 0, len(keys))
	for _, k := range keys {
		if p, ok := ParsePool(k); ok {
			out = append(out, p)
		}
	}
	return out, nil
}

// Claim removes a and b together, only if both are still in pool. Exactly one
// of several concurrent claims on the same pair succeeds.
func (q *Queue) Claim(ctx context.Context, pool Pool, a, b uuid.UUID) (bool, error) {
	if a == b {
		return false, nil
	}
	n, err := claimScript.Run(ctx, q.rdb,
		[]string{pool.redisKey(), userKey(a), userKey(b), poolsKey},
		a.String(), b.String(), pool.Key()).Int()
	return n == 1, err
}

// Clear empties every pool and returns the users that were removed.
func (q *Queue) Clear(ctx context.Context) ([]uuid.UUID, error) {
	raw, err := clearScript.Run(ctx, q.rdb, []string{poolsKey}).StringSlice()
	if err != nil {
		return nil, err
	}
	out := make([]uuid.UUID, 0, len(raw))
	for _, s := range raw {
		if id, err := uuid.Parse(s); err == nil {
			out = append(out, id)
		}
	}
	return out, nil
}

// QueueState returns the user's queue entry as a proto, or nil when not queued.
func (q *Queue) QueueState(ctx context.Context, userID uuid.UUID) (*monarchv1.QueueState, error) {
	pool, e, ok, err := q.Get(ctx, userID)
	if err != nil || !ok {
		return nil, err
	}
	return &monarchv1.QueueState{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: pool.TC.InitialSeconds, IncrementSeconds: pool.TC.IncrementSeconds},
		Rated:       pool.Rated, JoinedAt: timestamppb.New(e.JoinedAt),
	}, nil
}

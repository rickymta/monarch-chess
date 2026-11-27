package realtime

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// Presence is a sorted set per user: member = hub id, score = expiry in ms on
// the Redis clock. Every instance holding a connection of the user refreshes
// its own member, so one instance closing or dying never hides the others.

// refreshPresence sets this instance's member to now+ttl and keeps the key
// alive. ARGV: member, ttl in ms.
var refreshPresence = redis.NewScript(`
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`)

// removePresence drops this instance's member. ARGV: member.
var removePresence = redis.NewScript(`return redis.call('ZREM', KEYS[1], ARGV[1])`)

// onlineScript prunes expired members and returns 1 per key that still has one.
var onlineScript = redis.NewScript(`
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local out = {}
for i, k in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', k, '-inf', now)
  if redis.call('ZCARD', k) > 0 then out[i] = 1 else out[i] = 0 end
end
return out`)

// Online reports whether the user has a live connection on any instance.
func Online(ctx context.Context, rdb *redis.Client, userID uuid.UUID) (bool, error) {
	m, err := OnlineMany(ctx, rdb, []uuid.UUID{userID})
	if err != nil {
		return false, err
	}
	return m[userID], nil
}

// OnlineMany is Online for several users at once; the result has a key for
// every id given.
func OnlineMany(ctx context.Context, rdb *redis.Client, ids []uuid.UUID) (map[uuid.UUID]bool, error) {
	out := make(map[uuid.UUID]bool, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	keys := make([]string, len(ids))
	for i, id := range ids {
		keys[i] = presenceKey(id)
		out[id] = false
	}
	res, err := onlineScript.Run(ctx, rdb, keys).Slice()
	if err != nil {
		return nil, fmt.Errorf("realtime: presence: %w", err)
	}
	for i, v := range res {
		if n, _ := v.(int64); n > 0 {
			out[ids[i]] = true
		}
	}
	return out, nil
}

// CountOnline counts the users with a live connection on any instance. It
// walks the presence keys with SCAN and prunes expired members on the way, so
// a key whose members all expired does not count.
func CountOnline(ctx context.Context, rdb *redis.Client) (int, error) {
	total := 0
	seen := map[string]struct{}{}
	var cursor uint64
	for {
		keys, next, err := rdb.Scan(ctx, cursor, presenceKeyPrefix+"*", 1000).Result()
		if err != nil {
			return 0, fmt.Errorf("realtime: scan presence: %w", err)
		}
		// SCAN may return a key more than once.
		fresh := keys[:0]
		for _, k := range keys {
			if _, dup := seen[k]; !dup {
				seen[k] = struct{}{}
				fresh = append(fresh, k)
			}
		}
		if len(fresh) > 0 {
			res, err := onlineScript.Run(ctx, rdb, fresh).Slice()
			if err != nil {
				return 0, fmt.Errorf("realtime: presence: %w", err)
			}
			for _, v := range res {
				if n, _ := v.(int64); n > 0 {
					total++
				}
			}
		}
		cursor = next
		if cursor == 0 {
			return total, nil
		}
	}
}

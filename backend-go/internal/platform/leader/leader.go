// Package leader implements a Redis lease lock for singleton background work.
package leader

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

// acquireScript renews the lease when the caller already holds it, otherwise
// takes it if nobody does. It returns 1 when the caller holds the lock.
var acquireScript = redis.NewScript(`
local cur = redis.call('GET', KEYS[1])
if cur == ARGV[1] then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 1
end
if not cur then
  redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2], 'NX')
  return 1
end
return 0
`)

// releaseScript deletes the key only when the token matches.
var releaseScript = redis.NewScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`)

// Lock is one contender for a leader key. Each Lock has its own random token.
type Lock struct {
	rdb   *redis.Client
	key   string
	ttl   time.Duration
	token string
}

// New returns a Lock for key whose lease lasts ttl after each Acquire.
func New(rdb *redis.Client, key string, ttl time.Duration) *Lock {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(fmt.Sprintf("leader: random token: %v", err))
	}
	return &Lock{rdb: rdb, key: key, ttl: ttl, token: hex.EncodeToString(b)}
}

// Acquire takes or renews the lease and reports whether this Lock holds it.
func (l *Lock) Acquire(ctx context.Context) (bool, error) {
	n, err := acquireScript.Run(ctx, l.rdb, []string{l.key}, l.token, l.ttl.Milliseconds()).Int()
	if err != nil {
		return false, fmt.Errorf("leader %s: acquire: %w", l.key, err)
	}
	return n == 1, nil
}

// Release drops the lease if this Lock still holds it.
func (l *Lock) Release(ctx context.Context) error {
	if err := releaseScript.Run(ctx, l.rdb, []string{l.key}, l.token).Err(); err != nil {
		return fmt.Errorf("leader %s: release: %w", l.key, err)
	}
	return nil
}

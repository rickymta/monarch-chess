package realtime

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// Online reports whether the user has a live connection on any instance.
func Online(ctx context.Context, rdb *redis.Client, userID uuid.UUID) (bool, error) {
	n, err := rdb.Exists(ctx, presenceKey(userID)).Result()
	if err != nil {
		return false, fmt.Errorf("realtime: presence: %w", err)
	}
	return n > 0, nil
}

// delIfOwner removes the presence key only if this instance still owns it, so
// one instance closing its last connection cannot erase another's presence.
var delIfOwner = redis.NewScript(`
if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end
return 0`)

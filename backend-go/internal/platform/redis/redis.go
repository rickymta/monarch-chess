// Package redis creates the Redis client.
package redis

import goredis "github.com/redis/go-redis/v9"

// New parses url and builds a client; connections are established lazily.
func New(url string) (*goredis.Client, error) {
	opt, err := goredis.ParseURL(url)
	if err != nil {
		return nil, err
	}
	return goredis.NewClient(opt), nil
}

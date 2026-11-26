// Package db creates the PostgreSQL connection pool.
package db

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// NewPool parses url and builds a pool without connecting (lazy), so the
// process can boot while Postgres is down.
func NewPool(ctx context.Context, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	return pgxpool.NewWithConfig(ctx, cfg)
}

package realtime

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
)

// UserLookup answers whether a user may open a connection.
type UserLookup interface {
	IsBanned(ctx context.Context, id uuid.UUID) (bool, error)
	// SessionActive reports whether the session exists, is not revoked, has not
	// expired and belongs to scope (a ticket never outlives its session's app).
	SessionActive(ctx context.Context, sessionID uuid.UUID, scope principal.Scope) (bool, error)
}

// StoreUsers is the PostgreSQL-backed UserLookup. Unknown and soft-deleted users count as banned.
type StoreUsers struct {
	Queries *store.Queries
	Now     func() time.Time // nil means time.Now
}

// IsBanned implements UserLookup.
func (s StoreUsers) IsBanned(ctx context.Context, id uuid.UUID) (bool, error) {
	u, err := s.Queries.GetUserByID(ctx, pgtype.UUID{Bytes: id, Valid: true})
	if errors.Is(err, pgx.ErrNoRows) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	if u.DeletedAt.Valid {
		return true, nil // a soft-deleted account is treated like a banned one
	}
	if !u.BannedUntil.Valid {
		return false, nil
	}
	if u.BannedUntil.InfinityModifier == pgtype.Infinity {
		return true, nil
	}
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	return u.BannedUntil.Time.After(now), nil
}

// SessionActive implements UserLookup.
func (s StoreUsers) SessionActive(ctx context.Context, sessionID uuid.UUID, scope principal.Scope) (bool, error) {
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	sess, err := s.Queries.GetActiveSession(ctx, store.GetActiveSessionParams{
		ID:  pgtype.UUID{Bytes: sessionID, Valid: true},
		Now: pgtype.Timestamptz{Time: now, Valid: true},
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return principal.Scope(sess.Scope) == scope, nil
}

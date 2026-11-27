package auth

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/apperr"
	"monarch/backend/internal/store"
)

// touchInterval is the minimum gap between sliding-expiry writes.
const touchInterval = 5 * time.Minute

// ErrNoSession means the token is unknown, revoked or expired.
var ErrNoSession = errors.New("auth: no active session")

// BanError reports that the session's user is banned. Until is
// apperr.Permanent for permanent bans.
type BanError struct {
	Until  time.Time
	Reason string
}

func (e *BanError) Error() string {
	return fmt.Sprintf("auth: user banned until %s: %s", e.Until.Format(time.RFC3339), e.Reason)
}

// Sessions manages server-side login sessions. Only token hashes are stored.
type Sessions struct {
	q   *store.Queries
	now func() time.Time
}

// NewSessions returns a Sessions using now as its clock (nil means UTC wall time).
func NewSessions(q *store.Queries, now func() time.Time) *Sessions {
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	return &Sessions{q: q, now: now}
}

func pgUUID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

// Create starts a session of scope for userID and returns the raw token (shown once).
func (s *Sessions) Create(ctx context.Context, userID uuid.UUID, scope Scope, userAgent, ip string) (string, uuid.UUID, error) {
	raw, hash, err := NewToken()
	if err != nil {
		return "", uuid.Nil, err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return "", uuid.Nil, err
	}
	var addr *netip.Addr
	if a, err := netip.ParseAddr(ip); err == nil {
		addr = &a
	} else if ap, err := netip.ParseAddrPort(ip); err == nil {
		a := ap.Addr()
		addr = &a
	}
	_, err = s.q.CreateSession(ctx, store.CreateSessionParams{
		ID:        pgUUID(id),
		UserID:    pgUUID(userID),
		TokenHash: hash,
		UserAgent: userAgent,
		Ip:        addr,
		ExpiresAt: pgTime(s.now().Add(SessionTTL)),
		Scope:     string(scope),
	})
	if err != nil {
		return "", uuid.Nil, err
	}
	return raw, id, nil
}

// Authenticate resolves a raw token to a Principal. It returns ErrNoSession
// for unknown, revoked or expired sessions and *BanError for banned users.
// Expiry slides: when it lags now + SessionTTL by at least touchInterval it is
// pushed forward and touched is true (callers then refresh the cookie).
func (s *Sessions) Authenticate(ctx context.Context, raw string) (p Principal, touched bool, err error) {
	row, err := s.q.GetSessionByTokenHash(ctx, HashToken(raw))
	if errors.Is(err, pgx.ErrNoRows) {
		return Principal{}, false, ErrNoSession
	}
	if err != nil {
		return Principal{}, false, err
	}
	now := s.now()
	// A banned user is told so even on a session the ban just revoked, so the
	// client can show the reason instead of a bare "log in again".
	if row.BannedUntil.Valid {
		until := row.BannedUntil.Time
		if row.BannedUntil.InfinityModifier == pgtype.Infinity {
			until = apperr.Permanent
		}
		if until.After(now) {
			return Principal{}, false, &BanError{Until: until, Reason: row.BanReason.String}
		}
	}
	if row.DeletedAt.Valid || row.RevokedAt.Valid || !row.ExpiresAt.Time.After(now) {
		return Principal{}, false, ErrNoSession
	}
	if now.Add(SessionTTL).Sub(row.ExpiresAt.Time) >= touchInterval {
		err := s.q.TouchSession(ctx, store.TouchSessionParams{
			ID:         row.ID,
			LastSeenAt: pgTime(now),
			ExpiresAt:  pgTime(now.Add(SessionTTL)),
		})
		if err != nil {
			return Principal{}, false, err
		}
		touched = true
	}
	return Principal{UserID: row.UserID.Bytes, SessionID: row.ID.Bytes, Role: Role(row.Role), Scope: Scope(row.Scope)}, touched, nil
}

// Revoke ends one of userID's sessions. It returns ErrNoSession when no
// active session matched (not owned by userID, unknown, or already revoked).
func (s *Sessions) Revoke(ctx context.Context, userID, sessionID uuid.UUID) error {
	n, err := s.q.RevokeSession(ctx, store.RevokeSessionParams{
		At: pgTime(s.now()), ID: pgUUID(sessionID), UserID: pgUUID(userID),
	})
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNoSession
	}
	return nil
}

// RevokeAll ends all of userID's sessions, except the one given (if any).
func (s *Sessions) RevokeAll(ctx context.Context, userID uuid.UUID, except *uuid.UUID) error {
	var ex pgtype.UUID
	if except != nil {
		ex = pgUUID(*except)
	}
	return s.q.RevokeUserSessions(ctx, store.RevokeUserSessionsParams{
		At: pgTime(s.now()), UserID: pgUUID(userID), ExceptID: ex,
	})
}

// List returns userID's active sessions, most recently used first.
func (s *Sessions) List(ctx context.Context, userID uuid.UUID) ([]store.Session, error) {
	return s.q.ListActiveSessions(ctx, store.ListActiveSessionsParams{
		UserID: pgUUID(userID), Now: pgTime(s.now()),
	})
}

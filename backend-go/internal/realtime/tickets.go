package realtime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"monarch/backend/internal/principal"
)

const defaultTicketTTL = 30 * time.Second

// ErrBadTicket means the ticket is unknown, expired or already used.
var ErrBadTicket = errors.New("realtime: invalid ticket")

// Tickets issues single-use WebSocket tickets stored in Redis (hashed).
type Tickets struct {
	rdb *redis.Client
	ttl time.Duration
}

// NewTickets returns a ticket store; ttl 0 means 30 seconds.
func NewTickets(rdb *redis.Client, ttl time.Duration) *Tickets {
	if ttl <= 0 {
		ttl = defaultTicketTTL
	}
	return &Tickets{rdb: rdb, ttl: ttl}
}

func ticketKey(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return ticketKeyPrefix + hex.EncodeToString(sum[:])
}

// Issue creates a ticket for userID bound to the session that requested it, so
// revoking that session can close the socket it opens.
func (t *Tickets) Issue(ctx context.Context, userID, sessionID uuid.UUID, scope principal.Scope) (string, time.Time, error) {
	switch scope {
	case "":
		scope = principal.ScopePlayer
	case principal.ScopePlayer, principal.ScopeAdmin:
	default:
		return "", time.Time{}, fmt.Errorf("realtime: invalid ticket scope %q", scope)
	}
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", time.Time{}, fmt.Errorf("realtime: ticket entropy: %w", err)
	}
	raw := base64.RawURLEncoding.EncodeToString(b[:])
	expires := time.Now().UTC().Add(t.ttl)
	if err := t.rdb.Set(ctx, ticketKey(raw), userID.String()+":"+sessionID.String()+":"+string(scope), t.ttl).Err(); err != nil {
		return "", time.Time{}, fmt.Errorf("realtime: store ticket: %w", err)
	}
	return raw, expires, nil
}

// Redeem consumes a ticket (GETDEL) and returns its user, session and scope.
// A ticket works once. Tickets without a scope part predate scopes and are
// player tickets.
func (t *Tickets) Redeem(ctx context.Context, raw string) (userID, sessionID uuid.UUID, scope principal.Scope, err error) {
	if raw == "" {
		return uuid.Nil, uuid.Nil, "", ErrBadTicket
	}
	v, err := t.rdb.GetDel(ctx, ticketKey(raw)).Result()
	if errors.Is(err, redis.Nil) {
		return uuid.Nil, uuid.Nil, "", ErrBadTicket
	}
	if err != nil {
		return uuid.Nil, uuid.Nil, "", fmt.Errorf("realtime: redeem ticket: %w", err)
	}
	parts := strings.Split(v, ":")
	if len(parts) < 2 || len(parts) > 3 {
		return uuid.Nil, uuid.Nil, "", ErrBadTicket
	}
	scope = principal.ScopePlayer
	if len(parts) == 3 {
		scope = principal.Scope(parts[2])
		if scope != principal.ScopePlayer && scope != principal.ScopeAdmin {
			return uuid.Nil, uuid.Nil, "", ErrBadTicket
		}
	}
	userID, err = uuid.Parse(parts[0])
	if err != nil {
		return uuid.Nil, uuid.Nil, "", ErrBadTicket
	}
	sessionID, err = uuid.Parse(parts[1])
	if err != nil {
		return uuid.Nil, uuid.Nil, "", ErrBadTicket
	}
	return userID, sessionID, scope, nil
}

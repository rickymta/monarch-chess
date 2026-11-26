package realtime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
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

// Issue creates a ticket for userID.
func (t *Tickets) Issue(ctx context.Context, userID uuid.UUID) (string, time.Time, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", time.Time{}, fmt.Errorf("realtime: ticket entropy: %w", err)
	}
	raw := base64.RawURLEncoding.EncodeToString(b[:])
	expires := time.Now().UTC().Add(t.ttl)
	if err := t.rdb.Set(ctx, ticketKey(raw), userID.String(), t.ttl).Err(); err != nil {
		return "", time.Time{}, fmt.Errorf("realtime: store ticket: %w", err)
	}
	return raw, expires, nil
}

// Redeem consumes a ticket (GETDEL) and returns its user. A ticket works once.
func (t *Tickets) Redeem(ctx context.Context, raw string) (uuid.UUID, error) {
	if raw == "" {
		return uuid.Nil, ErrBadTicket
	}
	v, err := t.rdb.GetDel(ctx, ticketKey(raw)).Result()
	if errors.Is(err, redis.Nil) {
		return uuid.Nil, ErrBadTicket
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("realtime: redeem ticket: %w", err)
	}
	id, err := uuid.Parse(v)
	if err != nil {
		return uuid.Nil, ErrBadTicket
	}
	return id, nil
}

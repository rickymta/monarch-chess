// Package audit writes the append-only admin audit log and serves it to admins.
// It must stay a leaf package (apperr, store, principal and generated code only)
// so that game, progression and admin can all import it.
package audit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
)

// Actions recorded in the audit log.
const (
	ActionUserBan           = "user.ban"
	ActionUserUnban         = "user.unban"
	ActionUserRevokeSession = "user.revoke_sessions"
	ActionUserAdjustPoints  = "user.adjust_points"
	ActionUserResetRating   = "user.reset_rating"
	ActionUserVerifyEmail   = "user.verify_email"
	ActionUserSetRole       = "user.set_role"
	ActionUserDelete        = "user.delete"
	ActionUserRestore       = "user.restore"
	ActionGameAbort         = "game.abort"
	ActionGameAnnul         = "game.annul"
	ActionReportResolve     = "report.resolve"
	ActionReportDismiss     = "report.dismiss"
	ActionCatalogUpdate     = "catalog.update"
	ActionSettingsUpdate    = "settings.update"
	ActionSystemMaintenance = "system.maintenance"
	ActionSystemBanner      = "system.banner"
	ActionProgressionRetry  = "progression.retry"
	ActionChatDeleteMessage = "chat.delete_message"
	ActionChatMute          = "chat.mute"
	ActionChatUnmute        = "chat.unmute"
)

// Target types recorded in the audit log.
const (
	TargetUser        = "user"
	TargetGame        = "game"
	TargetReport      = "report"
	TargetCatalogItem = "catalog_item"
	TargetSetting     = "setting"
	TargetSystem      = "system"
	TargetOutbox      = "outbox"
	TargetChatMessage = "chat_message"
)

type ipKey struct{}

// WithIP returns ctx carrying the caller's IP address.
func WithIP(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, ipKey{}, ip)
}

// IPFrom returns the IP stored by WithIP, or "".
func IPFrom(ctx context.Context) string {
	s, _ := ctx.Value(ipKey{}).(string)
	return s
}

// Entry describes one audited action. Before and After are JSON-marshalled;
// nil is stored as NULL.
type Entry struct {
	Action, TargetType, TargetID string
	Before, After                any
	Reason                       string
}

// Record appends e to the audit log using q, which should be bound to the
// caller's transaction so the entry commits or rolls back with the action.
// The actor is the Principal in ctx; without one Record fails.
func Record(ctx context.Context, q *store.Queries, now time.Time, e Entry) error {
	p, ok := principal.From(ctx)
	if !ok {
		return errors.New("audit: no principal in context")
	}
	id, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("audit: id: %w", err)
	}
	before, err := marshal(e.Before)
	if err != nil {
		return fmt.Errorf("audit: before: %w", err)
	}
	after, err := marshal(e.After)
	if err != nil {
		return fmt.Errorf("audit: after: %w", err)
	}
	var ip *netip.Addr
	if a, err := netip.ParseAddr(IPFrom(ctx)); err == nil {
		a = a.Unmap()
		ip = &a
	}
	if err := q.InsertAuditLog(ctx, store.InsertAuditLogParams{
		ID:         pgtype.UUID{Bytes: id, Valid: true},
		ActorID:    pgtype.UUID{Bytes: p.UserID, Valid: true},
		Action:     e.Action,
		TargetType: e.TargetType,
		TargetID:   e.TargetID,
		Before:     before,
		After:      after,
		Reason:     e.Reason,
		Ip:         ip,
		CreatedAt:  pgtype.Timestamptz{Time: now, Valid: true},
	}); err != nil {
		return fmt.Errorf("audit: insert: %w", err)
	}
	return nil
}

func marshal(v any) ([]byte, error) {
	if v == nil {
		return nil, nil
	}
	return json.Marshal(v)
}

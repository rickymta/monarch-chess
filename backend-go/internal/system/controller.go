// Package system holds runtime system state shared by operators and clients:
// the maintenance switch and the announcement banner.
package system

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
)

// Controller changes system state and announces it to every connected client.
// The CLI and (later) the admin settings service both go through it.
type Controller struct {
	store *settings.Store
	bus   *realtime.Bus
	now   func() time.Time
	log   *slog.Logger
}

// NewController returns a Controller logging to log (nil means slog.Default).
// now is reserved for callers that need a deterministic clock; timestamps are
// written by the settings store.
func NewController(store *settings.Store, bus *realtime.Bus, now func() time.Time, log *slog.Logger) *Controller {
	if log == nil {
		log = slog.Default()
	}
	return &Controller{store: store, bus: bus, now: now, log: log}
}

// Invalidate drops the settings cache; call it after writing settings outside
// the controller.
func (c *Controller) Invalidate() { c.store.Invalidate() }

// SetMaintenance turns maintenance mode on or off with a message (<= 500
// chars), then announces the new state. An empty message while turning
// maintenance off keeps the previous message (this is the source of truth for
// that rule; AdminSettingsService mirrors it only to detect no-ops). by is the acting user (uuid.Nil
// for the CLI).
func (c *Controller) SetMaintenance(ctx context.Context, enabled bool, message string, by uuid.UUID) error {
	if !enabled && message == "" {
		// Read fresh: another process may have changed the stored message.
		c.store.Invalidate()
		snap, err := c.store.Get(ctx)
		if err != nil {
			return err
		}
		message = snap.MaintenanceMessage
	}
	raw, err := json.Marshal(struct {
		Enabled bool   `json:"enabled"`
		Message string `json:"message"`
	}{enabled, message})
	if err != nil {
		return err
	}
	if err := c.store.Set(ctx, "maintenance", raw, by); err != nil {
		return err
	}
	return c.announce(ctx)
}

// SetBanner sets the announcement banner (<= 500 chars; empty clears it), then
// announces the new state.
func (c *Controller) SetBanner(ctx context.Context, banner string, by uuid.UUID) error {
	raw, err := json.Marshal(banner)
	if err != nil {
		return err
	}
	if err := c.store.Set(ctx, "announcement_banner", raw, by); err != nil {
		return err
	}
	return c.announce(ctx)
}

// Status returns the current maintenance and banner state.
func (c *Controller) Status(ctx context.Context) (settings.Snapshot, error) {
	return c.store.Get(ctx)
}

// announce publishes the effective state after a successful write. A read or
// publish failure is logged only: the write already committed.
func (c *Controller) announce(ctx context.Context) error {
	snap, err := c.store.Get(ctx)
	if err != nil {
		// The write succeeded; failing the caller would invite a pointless retry.
		c.log.Error("announce: read settings after write failed", "err", err)
		return nil
	}
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_Announcement{Announcement: &monarchv1.Announcement{
		Message: snap.MaintenanceMessage, Maintenance: snap.Maintenance, Banner: snap.Banner,
	}}}
	if err := c.bus.Publish(ctx, realtime.SystemTopic, ev); err != nil {
		c.log.Warn("publish announcement failed", "err", err)
	}
	return nil
}

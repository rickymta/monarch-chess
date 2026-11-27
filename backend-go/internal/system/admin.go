package system

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/structpb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// AdminDeps are the dependencies of AdminSettingsService.
type AdminDeps struct {
	Pool       *pgxpool.Pool
	Queries    *store.Queries
	Store      *settings.Store
	Controller *Controller
	Now        func() time.Time
	Log        *slog.Logger
}

// AdminSettingsService implements monarchv1connect.AdminSettingsServiceHandler.
// Authorisation is enforced by the admin interceptor before a handler runs.
type AdminSettingsService struct {
	monarchv1connect.UnimplementedAdminSettingsServiceHandler // forward compatibility
	d                                                         AdminDeps
}

var _ monarchv1connect.AdminSettingsServiceHandler = (*AdminSettingsService)(nil)

// NewAdminSettingsService returns an AdminSettingsService; nil Now and Log get
// defaults.
func NewAdminSettingsService(d AdminDeps) *AdminSettingsService {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &AdminSettingsService{d: d}
}

// systemKeys are managed through SetMaintenance and SetBanner only.
var systemKeys = []string{"maintenance", "announcement_banner"}

func (a *AdminSettingsService) internal(err error) error {
	a.d.Log.Error("admin settings service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func invalidKey(key string) error {
	return apperr.New(connect.CodeInvalidArgument, fmt.Sprintf(apperr.MsgSettingInvalidFmt, key))
}

// toProto lists every editable setting sorted by key.
func toProto(eff map[string]json.RawMessage) ([]*monarchv1.Setting, error) {
	out := make([]*monarchv1.Setting, 0, len(eff))
	for k, raw := range eff {
		if slices.Contains(systemKeys, k) {
			continue
		}
		v := &structpb.Value{}
		if err := v.UnmarshalJSON(raw); err != nil {
			return nil, fmt.Errorf("setting %q: %w", k, err)
		}
		out = append(out, &monarchv1.Setting{Key: k, Value: v})
	}
	slices.SortFunc(out, func(x, y *monarchv1.Setting) int {
		switch {
		case x.Key < y.Key:
			return -1
		case x.Key > y.Key:
			return 1
		}
		return 0
	})
	return out, nil
}

// GetSettings returns the effective value of every editable setting.
func (a *AdminSettingsService) GetSettings(ctx context.Context, _ *connect.Request[monarchv1.GetSettingsRequest]) (*connect.Response[monarchv1.GetSettingsResponse], error) {
	eff, err := a.d.Store.Effective(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	list, err := toProto(eff)
	if err != nil {
		return nil, a.internal(err)
	}
	return connect.NewResponse(&monarchv1.GetSettingsResponse{Settings: list}), nil
}

// UpdateSettings validates every submitted key against one snapshot first, then
// writes the changed keys in a single transaction with one audit row per key.
// Any invalid key rejects the whole request and nothing is written.
func (a *AdminSettingsService) UpdateSettings(ctx context.Context, req *connect.Request[monarchv1.UpdateSettingsRequest]) (*connect.Response[monarchv1.UpdateSettingsResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	d := a.d
	// Cheap shape checks before touching the database.
	seen := make(map[string]bool, len(req.Msg.Settings))
	raws := make(map[string]json.RawMessage, len(req.Msg.Settings))
	for _, s := range req.Msg.Settings {
		if seen[s.Key] || slices.Contains(systemKeys, s.Key) || s.Value == nil {
			return nil, invalidKey(s.Key)
		}
		seen[s.Key] = true
		raw, err := s.Value.MarshalJSON()
		if err != nil {
			return nil, invalidKey(s.Key)
		}
		raws[s.Key] = raw
	}

	// Read outside any transaction: no row locks are held while reading settings.
	rewardOnly, err := d.Queries.ListRewardOnlyItemIDs(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	d.Store.Invalidate()
	base, err := d.Store.Get(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	next := base
	for _, s := range req.Msg.Settings { // request order keeps the result deterministic
		if next, err = settings.Validate(next, s.Key, raws[s.Key], rewardOnly); err != nil {
			return nil, invalidKey(s.Key)
		}
	}

	oldEnc, newEnc := settings.Encode(base), settings.Encode(next)
	var changed []string
	for _, s := range req.Msg.Settings {
		if string(oldEnc[s.Key]) != string(newEnc[s.Key]) {
			changed = append(changed, s.Key)
		}
	}
	if len(changed) > 0 {
		now := d.Now().UTC()
		tx, err := d.Pool.Begin(ctx)
		if err != nil {
			return nil, a.internal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		q := store.New(tx)
		for _, k := range changed {
			if err := q.UpsertSetting(ctx, store.UpsertSettingParams{
				Key: k, Value: newEnc[k], UpdatedBy: pgUUID(p.UserID), Now: pgTime(now),
			}); err != nil {
				return nil, a.internal(err)
			}
			if err := audit.Record(ctx, q, now, audit.Entry{
				Action: audit.ActionSettingsUpdate, TargetType: audit.TargetSetting, TargetID: k,
				Before: oldEnc[k], After: newEnc[k], Reason: req.Msg.Reason,
			}); err != nil {
				return nil, a.internal(err)
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, a.internal(err)
		}
		d.Store.Invalidate()
	}

	eff, err := d.Store.Effective(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	list, err := toProto(eff)
	if err != nil {
		return nil, a.internal(err)
	}
	return connect.NewResponse(&monarchv1.UpdateSettingsResponse{Settings: list}), nil
}

type maintenanceState struct {
	Enabled bool   `json:"enabled"`
	Message string `json:"message"`
}

func statusOf(s settings.Snapshot) *monarchv1.GetSystemStatusResponse {
	return &monarchv1.GetSystemStatusResponse{Maintenance: s.Maintenance, MaintenanceMessage: s.MaintenanceMessage, Banner: s.Banner}
}

// SetMaintenance switches maintenance mode through the Controller (which also
// announces it) and audits the change. The audit row is written in its own
// transaction right after the Controller's write, so the two are not atomic;
// that is accepted because the Controller is shared with the CLI.
func (a *AdminSettingsService) SetMaintenance(ctx context.Context, req *connect.Request[monarchv1.SetMaintenanceRequest]) (*connect.Response[monarchv1.SetMaintenanceResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	m := req.Msg
	before, err := a.freshStatus(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	msg := m.Message
	// Mirrors Controller.SetMaintenance, which owns the rule that an empty
	// message while turning off keeps the old one; used only to detect no-ops.
	if !m.Enabled && msg == "" {
		msg = before.MaintenanceMessage
	}
	want := maintenanceState{m.Enabled, msg}
	was := maintenanceState{before.Maintenance, before.MaintenanceMessage}
	if want == was {
		return connect.NewResponse(&monarchv1.SetMaintenanceResponse{Status: statusOf(before)}), nil
	}
	if err := a.d.Controller.SetMaintenance(ctx, m.Enabled, m.Message, p.UserID); err != nil {
		return nil, a.internal(err)
	}
	after, err := a.d.Controller.Status(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	if err := a.audit(ctx, audit.Entry{
		Action: audit.ActionSystemMaintenance, TargetType: audit.TargetSystem, TargetID: "maintenance",
		Before: was, After: maintenanceState{after.Maintenance, after.MaintenanceMessage}, Reason: m.Reason,
	}); err != nil {
		return nil, a.internal(err)
	}
	return connect.NewResponse(&monarchv1.SetMaintenanceResponse{Status: statusOf(after)}), nil
}

// SetBanner sets the announcement banner through the Controller and audits the
// change (see SetMaintenance for the atomicity note).
func (a *AdminSettingsService) SetBanner(ctx context.Context, req *connect.Request[monarchv1.SetBannerRequest]) (*connect.Response[monarchv1.SetBannerResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	m := req.Msg
	before, err := a.freshStatus(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	if before.Banner == m.Banner {
		return connect.NewResponse(&monarchv1.SetBannerResponse{Status: statusOf(before)}), nil
	}
	if err := a.d.Controller.SetBanner(ctx, m.Banner, p.UserID); err != nil {
		return nil, a.internal(err)
	}
	after, err := a.d.Controller.Status(ctx)
	if err != nil {
		return nil, a.internal(err)
	}
	if err := a.audit(ctx, audit.Entry{
		Action: audit.ActionSystemBanner, TargetType: audit.TargetSystem, TargetID: "banner",
		Before: before.Banner, After: after.Banner, Reason: m.Reason,
	}); err != nil {
		return nil, a.internal(err)
	}
	return connect.NewResponse(&monarchv1.SetBannerResponse{Status: statusOf(after)}), nil
}

// freshStatus reads the status bypassing the cache, which another replica or
// the CLI may have made stale.
func (a *AdminSettingsService) freshStatus(ctx context.Context) (settings.Snapshot, error) {
	a.d.Controller.Invalidate()
	return a.d.Controller.Status(ctx)
}

// audit records e after the Controller already applied the change; a failure is
// logged with the lost entry so it can be reconstructed.
func (a *AdminSettingsService) audit(ctx context.Context, e audit.Entry) error {
	err := func() error {
		tx, err := a.d.Pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if err := audit.Record(ctx, store.New(tx), a.d.Now().UTC(), e); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}()
	if err != nil {
		a.d.Log.Error("audit entry lost after settings write", "action", e.Action, "target", e.TargetID,
			"before", e.Before, "after", e.After, "reason", e.Reason, "err", err)
	}
	return err
}

func pgUUID(id [16]byte) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

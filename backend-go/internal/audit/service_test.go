package audit_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/testenv"
)

func list(t *testing.T, p *testenv.Player, req *monarchv1.ListAuditLogRequest) *monarchv1.ListAuditLogResponse {
	t.Helper()
	res, err := p.Staff.Audit.ListAuditLog(context.Background(), connect.NewRequest(req))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func TestListAuditLogFilters(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	t0 := time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)
	clk := testenv.NewClock(t0)
	api := testenv.StartAPI(t, testenv.New(t), testenv.WithClock(clk.Now))
	ctx := context.Background()
	a1 := api.NewPlayer(t, "AuditOne")
	a1.SetRole(t, "admin")
	a2 := api.NewPlayer(t, "AuditTwo")
	a2.SetRole(t, "admin")
	mod := api.NewPlayer(t, "AuditMod")
	mod.SetRole(t, "moderator")

	// Three actions at t0, t0+1h, t0+2h.
	if _, err := a1.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{Banner: "hello", Reason: "first"})); err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Hour)
	if _, err := a2.Staff.Settings.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{Enabled: true, Message: "brb", Reason: "second"})); err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Hour)
	if _, err := a1.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{Banner: "bye", Reason: "third"})); err != nil {
		t.Fatal(err)
	}

	reasons := func(r *monarchv1.ListAuditLogResponse) []string {
		var out []string
		for _, e := range r.Entries {
			out = append(out, e.Reason)
		}
		return out
	}
	eq := func(name string, got, want []string) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s = %v, want %v", name, got, want)
		}
		for i := range got {
			if got[i] != want[i] {
				t.Fatalf("%s = %v, want %v", name, got, want)
			}
		}
	}

	all := list(t, a1, &monarchv1.ListAuditLogRequest{})
	eq("all", reasons(all), []string{"third", "second", "first"}) // newest first
	if all.Page.Total != 3 || all.Page.Page != 1 || all.Page.PageSize != 20 {
		t.Errorf("page = %+v", all.Page)
	}
	e := all.Entries[0]
	if e.Actor == nil || e.Actor.Id != a1.ID.String() || e.Actor.DisplayName != "AuditOne" {
		t.Errorf("actor = %+v", e.Actor)
	}
	if e.Action != audit.ActionSystemBanner || e.TargetType != audit.TargetSystem || e.TargetId != "banner" {
		t.Errorf("entry = %+v", e)
	}
	if e.Before.GetStringValue() != "hello" || e.After.GetStringValue() != "bye" {
		t.Errorf("before/after = %v / %v", e.Before, e.After)
	}
	if !e.CreatedAt.AsTime().Equal(t0.Add(2 * time.Hour)) {
		t.Errorf("created_at = %v", e.CreatedAt.AsTime())
	}

	eq("actor", reasons(list(t, a1, &monarchv1.ListAuditLogRequest{ActorId: a2.ID.String()})), []string{"second"})
	eq("action", reasons(list(t, a1, &monarchv1.ListAuditLogRequest{Action: audit.ActionSystemBanner})), []string{"third", "first"})
	eq("target", reasons(list(t, a1, &monarchv1.ListAuditLogRequest{TargetType: audit.TargetSystem, TargetId: "maintenance"})), []string{"second"})
	eq("range", reasons(list(t, a1, &monarchv1.ListAuditLogRequest{
		From: timestamppb.New(t0.Add(30 * time.Minute)), To: timestamppb.New(t0.Add(90 * time.Minute)),
	})), []string{"second"})
	eq("from", reasons(list(t, a1, &monarchv1.ListAuditLogRequest{From: timestamppb.New(t0.Add(time.Hour))})), []string{"third", "second"})
	paged := list(t, a1, &monarchv1.ListAuditLogRequest{Page: &monarchv1.PageRequest{Page: 2, PageSize: 2}})
	eq("page 2", reasons(paged), []string{"first"})
	if paged.Page.Total != 3 {
		t.Errorf("paged total = %d", paged.Page.Total)
	}

	// from after to is invalid.
	_, err := a1.Staff.Audit.ListAuditLog(ctx, connect.NewRequest(&monarchv1.ListAuditLogRequest{
		From: timestamppb.New(t0.Add(time.Hour)), To: timestamppb.New(t0),
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("from > to: %v", err)
	}

	// Authz: admin only.
	req := connect.NewRequest(&monarchv1.ListAuditLogRequest{})
	if _, err := mod.Staff.Audit.ListAuditLog(ctx, req); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("moderator: %v", err)
	}
	player := api.NewPlayer(t, "AuditPlain")
	if _, err := player.Staff.Audit.ListAuditLog(ctx, connect.NewRequest(&monarchv1.ListAuditLogRequest{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("player: %v", err)
	}
	if _, err := api.Guest().Staff.Audit.ListAuditLog(ctx, connect.NewRequest(&monarchv1.ListAuditLogRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("guest: %v", err)
	}
}

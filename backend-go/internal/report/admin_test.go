package report_test

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func staffPlayer(t *testing.T, api *testenv.API, name, role string) *testenv.Player {
	t.Helper()
	p := api.NewPlayer(t, name)
	p.SetRole(t, role)
	return p
}

func listReports(t *testing.T, p *testenv.Player, req *monarchv1.ListReportsRequest) *monarchv1.ListReportsResponse {
	t.Helper()
	res, err := p.Staff.Report.ListReports(context.Background(), connect.NewRequest(req))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func reportIDs(rs []*monarchv1.Report) []string {
	out := make([]string, len(rs))
	for i, r := range rs {
		out[i] = r.Id
	}
	return out
}

func equalIDs(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func count(t *testing.T, env *testenv.Env, q string, args ...any) int {
	t.Helper()
	var n int
	if err := env.Pool.QueryRow(context.Background(), q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestAdminReports(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	ctx := context.Background()
	mod := staffPlayer(t, api, "Modx", "moderator")
	a := api.NewPlayer(t, "ReporterA")
	b := api.NewPlayer(t, "ReporterB")
	x := api.NewPlayer(t, "TargetX")
	y := api.NewPlayer(t, "TargetY")
	abuse := monarchv1.ReportReason_REPORT_REASON_ABUSE

	// r1 (a->x), r2 (b->x), r3 (a->y), filed in that order.
	var ids []string
	for _, f := range []struct {
		p      *testenv.Player
		target *testenv.Player
	}{{a, x}, {b, x}, {a, y}} {
		res, err := file(f.p, f.target.ID.String(), "", abuse, "rude")
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, res.ReportId)
		time.Sleep(5 * time.Millisecond)
	}
	r1, r2, r3 := ids[0], ids[1], ids[2]

	t.Run("open queue oldest first", func(t *testing.T) {
		res := listReports(t, mod, &monarchv1.ListReportsRequest{Status: monarchv1.ReportStatus_REPORT_STATUS_OPEN})
		if !equalIDs(reportIDs(res.Reports), []string{r1, r2, r3}) || res.Page.Total != 3 {
			t.Fatalf("open = %v total %d", reportIDs(res.Reports), res.Page.Total)
		}
		first := res.Reports[0]
		if first.Reporter.Id != a.ID.String() || first.Target.Id != x.ID.String() || first.Details != "rude" ||
			first.Status != monarchv1.ReportStatus_REPORT_STATUS_OPEN || first.HandledBy != nil {
			t.Fatalf("first = %v", first)
		}
	})
	t.Run("unspecified lists newest first", func(t *testing.T) {
		res := listReports(t, mod, &monarchv1.ListReportsRequest{})
		if !equalIDs(reportIDs(res.Reports), []string{r3, r2, r1}) {
			t.Fatalf("all = %v", reportIDs(res.Reports))
		}
	})
	t.Run("filter by target and paging", func(t *testing.T) {
		res := listReports(t, mod, &monarchv1.ListReportsRequest{TargetId: x.ID.String()})
		if !equalIDs(reportIDs(res.Reports), []string{r2, r1}) || res.Page.Total != 2 {
			t.Fatalf("target x = %v total %d", reportIDs(res.Reports), res.Page.Total)
		}
		res = listReports(t, mod, &monarchv1.ListReportsRequest{Page: &monarchv1.PageRequest{Page: 2, PageSize: 2}})
		if !equalIDs(reportIDs(res.Reports), []string{r1}) || res.Page.Total != 3 || res.Page.Page != 2 {
			t.Fatalf("page 2 = %v %v", reportIDs(res.Reports), res.Page)
		}
	})

	t.Run("resolve with note", func(t *testing.T) {
		note := strings.Repeat("ế", 1000)
		res, err := mod.Staff.Report.ResolveReport(ctx, connect.NewRequest(&monarchv1.ResolveReportRequest{ReportId: r1, Note: note}))
		if err != nil {
			t.Fatal(err)
		}
		r := res.Msg.Report
		if r.Status != monarchv1.ReportStatus_REPORT_STATUS_RESOLVED || r.Note != note || r.HandledAt == nil ||
			r.HandledBy.Id != mod.ID.String() || r.Reporter.Id != a.ID.String() || r.Target.Id != x.ID.String() {
			t.Fatalf("resolved = %v", r)
		}
		if n := count(t, env, `SELECT count(*) FROM admin_audit_log WHERE action='report.resolve' AND target_type='report' AND target_id=$1 AND actor_id=$2`, r1, mod.ID); n != 1 {
			t.Fatalf("resolve audit rows = %d", n)
		}
		open := listReports(t, mod, &monarchv1.ListReportsRequest{Status: monarchv1.ReportStatus_REPORT_STATUS_OPEN})
		if !equalIDs(reportIDs(open.Reports), []string{r2, r3}) {
			t.Fatalf("open after resolve = %v", reportIDs(open.Reports))
		}
		done := listReports(t, mod, &monarchv1.ListReportsRequest{Status: monarchv1.ReportStatus_REPORT_STATUS_RESOLVED})
		if len(done.Reports) != 1 || done.Reports[0].Id != r1 || done.Reports[0].HandledBy.Id != mod.ID.String() {
			t.Fatalf("resolved list = %v", done.Reports)
		}
	})
	t.Run("second resolve or dismiss is refused", func(t *testing.T) {
		_, err := mod.Staff.Report.ResolveReport(ctx, connect.NewRequest(&monarchv1.ResolveReportRequest{ReportId: r1}))
		wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgReportHandled)
		_, err = mod.Staff.Report.DismissReport(ctx, connect.NewRequest(&monarchv1.DismissReportRequest{ReportId: r1}))
		wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgReportHandled)
		if n := count(t, env, `SELECT count(*) FROM admin_audit_log WHERE target_id=$1`, r1); n != 1 {
			t.Fatalf("audit rows for r1 = %d, want 1", n)
		}
	})
	t.Run("unknown report", func(t *testing.T) {
		_, err := mod.Staff.Report.ResolveReport(ctx, connect.NewRequest(&monarchv1.ResolveReportRequest{ReportId: uuid.NewString()}))
		wantErr(t, err, connect.CodeNotFound, apperr.MsgReportNotFound)
		_, err = mod.Staff.Report.DismissReport(ctx, connect.NewRequest(&monarchv1.DismissReportRequest{ReportId: uuid.NewString()}))
		wantErr(t, err, connect.CodeNotFound, apperr.MsgReportNotFound)
	})
	t.Run("dismiss", func(t *testing.T) {
		res, err := mod.Staff.Report.DismissReport(ctx, connect.NewRequest(&monarchv1.DismissReportRequest{ReportId: r2, Note: "no evidence"}))
		if err != nil {
			t.Fatal(err)
		}
		if r := res.Msg.Report; r.Status != monarchv1.ReportStatus_REPORT_STATUS_DISMISSED || r.Note != "no evidence" || r.HandledBy.Id != mod.ID.String() {
			t.Fatalf("dismissed = %v", r)
		}
		if n := count(t, env, `SELECT count(*) FROM admin_audit_log WHERE action='report.dismiss' AND target_id=$1`, r2); n != 1 {
			t.Fatalf("dismiss audit rows = %d", n)
		}
	})
	t.Run("concurrent handling has one winner", func(t *testing.T) {
		mod2 := staffPlayer(t, api, "Mody", "moderator")
		var wg sync.WaitGroup
		errs := make([]error, 2)
		for i, m := range []*testenv.Player{mod, mod2} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				_, errs[i] = m.Staff.Report.ResolveReport(ctx, connect.NewRequest(&monarchv1.ResolveReportRequest{ReportId: r3}))
			}()
		}
		wg.Wait()
		ok := 0
		for _, err := range errs {
			if err == nil {
				ok++
			} else {
				wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgReportHandled)
			}
		}
		if ok != 1 {
			t.Fatalf("successes = %d, errs %v", ok, errs)
		}
		if n := count(t, env, `SELECT count(*) FROM admin_audit_log WHERE action='report.resolve' AND target_id=$1`, r3); n != 1 {
			t.Fatalf("audit rows for r3 = %d", n)
		}
	})
	t.Run("note too long is rejected", func(t *testing.T) {
		_, err := mod.Staff.Report.ResolveReport(ctx, connect.NewRequest(&monarchv1.ResolveReportRequest{ReportId: r3, Note: strings.Repeat("a", 1001)}))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("err = %v", err)
		}
	})
}

func TestAdminReportsAuthz(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	ctx := context.Background()
	a := api.NewPlayer(t, "ReporterA")
	x := api.NewPlayer(t, "TargetX")
	res, err := file(a, x.ID.String(), "", monarchv1.ReportReason_REPORT_REASON_OTHER, "")
	if err != nil {
		t.Fatal(err)
	}
	id := res.ReportId
	calls := map[string]func(c monarchv1connectClient) error{
		"ListReports": func(c monarchv1connectClient) error {
			_, err := c.ListReports(ctx, connect.NewRequest(&monarchv1.ListReportsRequest{}))
			return err
		},
		"ResolveReport": func(c monarchv1connectClient) error {
			_, err := c.ResolveReport(ctx, connect.NewRequest(&monarchv1.ResolveReportRequest{ReportId: id}))
			return err
		},
		"DismissReport": func(c monarchv1connectClient) error {
			_, err := c.DismissReport(ctx, connect.NewRequest(&monarchv1.DismissReportRequest{ReportId: id}))
			return err
		},
	}
	player := api.NewPlayer(t, "Plain")
	mod := staffPlayer(t, api, "Modx", "moderator")
	for name, call := range calls {
		if err := call(api.Guest().Staff.Report); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("%s guest: %v", name, err)
		}
		if err := call(player.Staff.Report); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s player: %v", name, err)
		}
	}
	for _, name := range []string{"ListReports", "ResolveReport"} {
		if err := calls[name](mod.Staff.Report); err != nil {
			t.Errorf("%s moderator: %v", name, err)
		}
	}
	// The report is already handled: a moderator passes authz, then hits the state check.
	wantErr(t, calls["DismissReport"](mod.Staff.Report), connect.CodeFailedPrecondition, apperr.MsgReportHandled)
}

type monarchv1connectClient = monarchv1connect.AdminReportServiceClient

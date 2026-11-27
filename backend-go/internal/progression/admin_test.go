package progression_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/testenv"
)

func (f *fixture) staff(t *testing.T, name, role string) *testenv.Player {
	t.Helper()
	p := f.api.NewPlayer(t, name)
	p.SetRole(t, role)
	return p
}

func listOutbox(t *testing.T, p *testenv.Player, filter monarchv1.OutboxFilter) []*monarchv1.OutboxRow {
	t.Helper()
	res, err := p.Staff.Progression.ListOutbox(context.Background(), connect.NewRequest(&monarchv1.ListOutboxRequest{Filter: filter}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Rows
}

func TestListOutboxFailed(t *testing.T) {
	f := start(t)
	admin := f.staff(t, "OutboxAdmin", "admin")
	w1, b1 := f.players(t, false)
	w2, b2 := f.players(t, false)
	failedGame := playMate(t, w1, b1, false)
	f.clk.Advance(time.Minute)
	pendingGame := playMate(t, w2, b2, false)
	f.exec(t, `UPDATE progression_outbox SET attempts = $2, last_error = 'boom' WHERE game_id = $1`, uuid.MustParse(failedGame), progression.MaxAttempts)
	f.exec(t, `UPDATE progression_outbox SET attempts = 2 WHERE game_id = $1`, uuid.MustParse(pendingGame))

	ids := func(rows []*monarchv1.OutboxRow) []string {
		var out []string
		for _, r := range rows {
			out = append(out, r.GameId)
		}
		return out
	}
	failed := listOutbox(t, admin, monarchv1.OutboxFilter_OUTBOX_FILTER_FAILED)
	if got := ids(failed); len(got) != 1 || got[0] != failedGame {
		t.Fatalf("FAILED = %v, want [%s]", got, failedGame)
	}
	if r := failed[0]; r.Attempts != progression.MaxAttempts || r.LastError != "boom" || r.Kind != "finish" || r.ProcessedAt != nil {
		t.Errorf("failed row = %+v", r)
	}
	pending := listOutbox(t, admin, monarchv1.OutboxFilter_OUTBOX_FILTER_PENDING)
	if got := ids(pending); len(got) != 1 || got[0] != pendingGame {
		t.Fatalf("PENDING = %v, want [%s]", got, pendingGame)
	}
	all := listOutbox(t, admin, monarchv1.OutboxFilter_OUTBOX_FILTER_ALL)
	if len(all) != 2 || all[0].GameId != pendingGame { // newest first
		t.Fatalf("ALL = %v", ids(all))
	}
	// Processed rows are neither failed nor pending but still listed under ALL.
	f.clk.Advance(time.Minute)
	f.exec(t, `UPDATE progression_outbox SET attempts = 0, next_attempt_at = $1`, f.clk.Now())
	f.tick(t)
	if n := len(listOutbox(t, admin, monarchv1.OutboxFilter_OUTBOX_FILTER_PENDING)); n != 0 {
		t.Errorf("PENDING after tick = %d", n)
	}
	if n := len(listOutbox(t, admin, monarchv1.OutboxFilter_OUTBOX_FILTER_ALL)); n != 2 {
		t.Errorf("ALL after tick = %d", n)
	}
	// Paging: size 1 returns one row and the total.
	res, err := admin.Staff.Progression.ListOutbox(context.Background(), connect.NewRequest(&monarchv1.ListOutboxRequest{
		Page: &monarchv1.PageRequest{Page: 2, PageSize: 1}, Filter: monarchv1.OutboxFilter_OUTBOX_FILTER_ALL,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Msg.Rows) != 1 || res.Msg.Page.Total != 2 || res.Msg.Page.Page != 2 {
		t.Errorf("paged = %d rows, page %+v", len(res.Msg.Rows), res.Msg.Page)
	}
}

func TestRetryOutbox(t *testing.T) {
	f := start(t)
	admin := f.staff(t, "RetryAdmin", "admin")
	w, b := f.players(t, true)
	gid := playMate(t, w, b, true)
	gu := uuid.MustParse(gid)
	f.exec(t, `UPDATE progression_outbox SET attempts = $2, last_error = 'boom' WHERE game_id = $1`, gu, progression.MaxAttempts)
	if n := f.tick(t); n != 0 {
		t.Fatalf("tick processed %d failed rows", n)
	}

	f.clk.Advance(time.Hour)
	res, err := admin.Staff.Progression.RetryOutbox(context.Background(), connect.NewRequest(&monarchv1.RetryOutboxRequest{
		GameId: gid, Kind: "finish", Reason: "fixed the cause",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if r := res.Msg.Row; r.Attempts != 0 || r.LastError != "boom" || !r.NextAttemptAt.AsTime().Equal(f.clk.Now()) {
		t.Errorf("row = %+v", r)
	}
	if n := f.count(t, `SELECT count(*) FROM admin_audit_log WHERE action = 'progression.retry' AND target_type = 'outbox' AND target_id = $1 AND reason = 'fixed the cause'`, gid+":finish"); n != 1 {
		t.Fatalf("audit rows = %d", n)
	}
	if n := f.tick(t); n != 1 {
		t.Fatalf("tick after retry processed %d, want 1", n)
	}
	if n := f.count(t, `SELECT count(*) FROM progression_outbox WHERE game_id = $1 AND processed_at IS NOT NULL`, gu); n != 1 {
		t.Fatal("row not processed after retry")
	}

	// Already processed: FailedPrecondition, no new audit row.
	_, err = admin.Staff.Progression.RetryOutbox(context.Background(), connect.NewRequest(&monarchv1.RetryOutboxRequest{GameId: gid, Kind: "finish"}))
	wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgOutboxProcessed)
	// Unknown row.
	_, err = admin.Staff.Progression.RetryOutbox(context.Background(), connect.NewRequest(&monarchv1.RetryOutboxRequest{GameId: gid, Kind: "annul"}))
	wantErr(t, err, connect.CodeNotFound, apperr.MsgOutboxNotFound)
	if n := f.count(t, `SELECT count(*) FROM admin_audit_log WHERE action = 'progression.retry'`); n != 1 {
		t.Errorf("audit rows after rejected retries = %d, want 1", n)
	}
}

func TestRetryOutboxPendingRejected(t *testing.T) {
	f := start(t)
	admin := f.staff(t, "NoopAdmin", "admin")
	w, b := f.players(t, false)
	gid := playMate(t, w, b, false)
	f.exec(t, `UPDATE progression_outbox SET attempts = 3, last_error = 'x' WHERE game_id = $1`, uuid.MustParse(gid))
	_, err := admin.Staff.Progression.RetryOutbox(context.Background(), connect.NewRequest(&monarchv1.RetryOutboxRequest{GameId: gid, Kind: "finish"}))
	wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgOutboxNotFailed)
	if n := f.count(t, `SELECT count(*) FROM progression_outbox WHERE game_id = $1 AND attempts = 3 AND last_error = 'x'`, uuid.MustParse(gid)); n != 1 {
		t.Errorf("a pending row must be left alone, matching rows = %d", n)
	}
	if n := f.count(t, `SELECT count(*) FROM admin_audit_log`); n != 0 {
		t.Errorf("audit rows = %d, want 0", n)
	}
}

func TestAdminProgressionAuthz(t *testing.T) {
	f := start(t)
	ctx := context.Background()
	w, b := f.players(t, false)
	gid := playMate(t, w, b, false)
	calls := map[string]func(c monarchv1connectClient) error{
		"ListOutbox": func(c monarchv1connectClient) error {
			_, err := c.ListOutbox(ctx, connect.NewRequest(&monarchv1.ListOutboxRequest{}))
			return err
		},
		"RetryOutbox": func(c monarchv1connectClient) error {
			_, err := c.RetryOutbox(ctx, connect.NewRequest(&monarchv1.RetryOutboxRequest{GameId: gid, Kind: "finish"}))
			return err
		},
	}
	player := f.api.NewPlayer(t, "PlainP")
	mod := f.staff(t, "ModP", "moderator")
	admin := f.staff(t, "AdminP", "admin")
	for name, call := range calls {
		if err := call(f.api.Guest().Staff.Progression); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("%s guest: %v", name, err)
		}
		if err := call(player.Staff.Progression); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s player: %v", name, err)
		}
		if err := call(mod.Staff.Progression); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s moderator: %v", name, err)
		}
		// The admin passes authorisation; the pending row makes RetryOutbox
		// itself answer FailedPrecondition.
		if err := call(admin.Staff.Progression); err != nil && connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("%s admin: %v", name, err)
		}
	}
}

// TestWorkerStopsOnCancel cancels the context while the worker waits on a row
// lock; the cancellation must not be counted as a failed attempt.
func TestWorkerStopsOnCancel(t *testing.T) {
	f := start(t)
	w, b := f.players(t, true)
	gid := playMate(t, w, b, true)
	gu := uuid.MustParse(gid)
	pool := f.api.Env.Pool

	blocker, err := pool.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = blocker.Rollback(context.Background()) }()
	if _, err := blocker.Exec(context.Background(), `SELECT 1 FROM users WHERE id = ANY($1) FOR UPDATE`, []uuid.UUID{w.ID, b.ID}); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = f.api.App.Progression.Tick(ctx)
	}()
	deadline := time.Now().Add(10 * time.Second)
	for f.count(t, `SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'`) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("worker never blocked on the row lock")
		}
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	wg.Wait()

	if n := f.count(t, `SELECT attempts FROM progression_outbox WHERE game_id = $1`, gu); n != 0 {
		t.Errorf("attempts = %d after cancel, want 0", n)
	}
	if n := f.count(t, `SELECT count(*) FROM progression_outbox WHERE game_id = $1 AND last_error IS NOT NULL`, gu); n != 0 {
		t.Error("last_error set by a cancelled tick")
	}
}

type monarchv1connectClient = interface {
	ListOutbox(context.Context, *connect.Request[monarchv1.ListOutboxRequest]) (*connect.Response[monarchv1.ListOutboxResponse], error)
	RetryOutbox(context.Context, *connect.Request[monarchv1.RetryOutboxRequest]) (*connect.Response[monarchv1.RetryOutboxResponse], error)
}

func wantErr(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	var ce *connect.Error
	if !errors.As(err, &ce) || ce.Code() != code || ce.Message() != msg {
		t.Fatalf("err = %v, want %v %q", err, code, msg)
	}
}

package audit_test

import (
	"context"
	"encoding/json"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"monarch/backend/internal/audit"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func seedActor(t *testing.T, env *testenv.Env) context.Context {
	t.Helper()
	id := uuid.New()
	if _, err := env.Pool.Exec(context.Background(),
		`INSERT INTO users (id, email, display_name, role) VALUES ($1, 'a@example.com', 'a', 'admin')`, id); err != nil {
		t.Fatal(err)
	}
	return principal.With(context.Background(), principal.Principal{UserID: id, Role: principal.RoleAdmin})
}

func TestAuditAppendOnly(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := seedActor(t, env)
	if err := audit.Record(ctx, env.Queries, time.Now().UTC(), audit.Entry{
		Action: audit.ActionUserBan, TargetType: audit.TargetUser, TargetID: "x",
	}); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`UPDATE admin_audit_log SET reason = 'x'`, `DELETE FROM admin_audit_log`, `TRUNCATE admin_audit_log`} {
		_, err := env.Pool.Exec(context.Background(), q)
		if err == nil || !strings.Contains(err.Error(), "append-only") {
			t.Errorf("%s: err = %v, want append-only", q, err)
		}
	}
}

func TestAuditRecord(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := seedActor(t, env)
	ctx = audit.WithIP(ctx, "203.0.113.7")
	actor, _ := principal.From(ctx)
	now := time.Now().UTC().Truncate(time.Microsecond)
	count := func() int {
		var n int
		if err := env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM admin_audit_log`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	entry := audit.Entry{
		Action: audit.ActionUserSetRole, TargetType: audit.TargetUser, TargetID: "u1",
		Before: map[string]string{"role": "player"}, After: map[string]string{"role": "moderator"}, Reason: "promote",
	}

	tx, err := env.Pool.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if err := audit.Record(ctx, store.New(tx), now, entry); err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback(context.Background()); err != nil {
		t.Fatal(err)
	}
	if n := count(); n != 0 {
		t.Fatalf("rolled back tx left %d rows", n)
	}

	err = pgxTx(t, env, func(tx pgx.Tx) error { return audit.Record(ctx, store.New(tx), now, entry) })
	if err != nil {
		t.Fatal(err)
	}
	if n := count(); n != 1 {
		t.Fatalf("rows = %d, want 1", n)
	}
	var (
		aid           uuid.UUID
		action, tt, i string
		reason        string
		ip            netip.Addr
		before, after []byte
		created       time.Time
	)
	if err := env.Pool.QueryRow(context.Background(),
		`SELECT actor_id, action, target_id, reason, ip, before, after, created_at, target_type FROM admin_audit_log`).
		Scan(&aid, &action, &i, &reason, &ip, &before, &after, &created, &tt); err != nil {
		t.Fatal(err)
	}
	if aid != actor.UserID || action != "user.set_role" || tt != "user" || i != "u1" || reason != "promote" ||
		ip.String() != "203.0.113.7" || !created.Equal(now) {
		t.Errorf("row mismatch: %v %s %s %s %s %v", aid, action, tt, i, reason, ip)
	}
	var b, a map[string]string
	if json.Unmarshal(before, &b) != nil || json.Unmarshal(after, &a) != nil || b["role"] != "player" || a["role"] != "moderator" {
		t.Errorf("json mismatch: %s %s", before, after)
	}

	// Empty/invalid IP and nil before/after are stored as NULL.
	bad := audit.WithIP(ctx, "not-an-ip")
	if err := audit.Record(bad, env.Queries, now, audit.Entry{Action: audit.ActionSystemBanner, TargetType: audit.TargetSystem, TargetID: "banner"}); err != nil {
		t.Fatal(err)
	}
	var nulls int
	if err := env.Pool.QueryRow(context.Background(),
		`SELECT count(*) FROM admin_audit_log WHERE ip IS NULL AND before IS NULL AND after IS NULL`).Scan(&nulls); err != nil || nulls != 1 {
		t.Fatalf("null row count = %d err=%v", nulls, err)
	}

	// No principal: error, nothing written.
	if err := audit.Record(context.Background(), env.Queries, now, entry); err == nil {
		t.Error("Record without principal should fail")
	}
}

func pgxTx(t *testing.T, env *testenv.Env, f func(pgx.Tx) error) error {
	t.Helper()
	tx, err := env.Pool.Begin(context.Background())
	if err != nil {
		return err
	}
	if err := f(tx); err != nil {
		_ = tx.Rollback(context.Background())
		return err
	}
	return tx.Commit(context.Background())
}

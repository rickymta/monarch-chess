package admin_test

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/admin"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func discard() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func mkUser(t *testing.T, q *store.Queries, email, name, role string) store.User {
	t.Helper()
	id, _ := uuid.NewV7()
	u, err := q.CreateUser(context.Background(), store.CreateUserParams{
		ID: pgtype.UUID{Bytes: id, Valid: true}, Email: email, DisplayName: name, Role: role, Avatar: "pawn",
	})
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func TestCreateAdmin(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	q := testenv.New(t).Queries
	ctx := context.Background()
	u, err := admin.CreateAdmin(ctx, q, " Root@Example.com ", "Root Admin", "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if u.Role != "admin" || !u.EmailVerifiedAt.Valid || u.Email != "root@example.com" || !u.PasswordHash.Valid {
		t.Fatalf("unexpected user: %+v", u)
	}
	_, err = admin.CreateAdmin(ctx, q, "root@example.com", "Other Name", "correct horse")
	if err == nil || !strings.Contains(err.Error(), "promote") {
		t.Fatalf("want duplicate error suggesting promote, got %v", err)
	}
	if _, err := admin.CreateAdmin(ctx, q, "bad", "Root Admin", "correct horse"); err == nil {
		t.Fatal("want invalid email error")
	}
}

func TestPromote(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	q := testenv.New(t).Queries
	ctx := context.Background()
	mkUser(t, q, "p@y.vn", "Player One", "player")
	if err := admin.Promote(ctx, q, "P@y.vn"); err != nil {
		t.Fatal(err)
	}
	u, _ := q.GetUserByEmail(ctx, "p@y.vn")
	if u.Role != "admin" {
		t.Fatalf("role = %s", u.Role)
	}
	if err := admin.Promote(ctx, q, "nobody@y.vn"); err == nil {
		t.Fatal("want not-found error")
	}
}

func TestBootstrapPromotesOnlyWhenNoAdmin(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	q := testenv.New(t).Queries
	ctx := context.Background()
	ux := mkUser(t, q, "x@y.vn", "Player X", "player")
	// Unverified email: must not be promoted.
	if err := admin.BootstrapFromEnv(ctx, q, "x@y.vn", discard()); err != nil {
		t.Fatal(err)
	}
	if u, _ := q.GetUserByEmail(ctx, "x@y.vn"); u.Role != "player" {
		t.Fatalf("unverified user promoted: role %s", u.Role)
	}
	if err := q.MarkEmailVerified(ctx, store.MarkEmailVerifiedParams{
		At: pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}, ID: ux.ID,
	}); err != nil {
		t.Fatal(err)
	}
	if err := admin.BootstrapFromEnv(ctx, q, "x@y.vn", discard()); err != nil {
		t.Fatal(err)
	}
	if u, _ := q.GetUserByEmail(ctx, "x@y.vn"); u.Role != "admin" {
		t.Fatalf("want admin, got %s", u.Role)
	}

	q2 := testenv.New(t).Queries
	mkUser(t, q2, "boss@y.vn", "Boss Admin", "admin")
	mkUser(t, q2, "z@y.vn", "Player Z", "player")
	if err := admin.BootstrapFromEnv(ctx, q2, "z@y.vn", discard()); err != nil {
		t.Fatal(err)
	}
	if u, _ := q2.GetUserByEmail(ctx, "z@y.vn"); u.Role != "player" {
		t.Fatalf("want player, got %s", u.Role)
	}
	// missing user: no error, nothing created
	q3 := testenv.New(t).Queries
	if err := admin.BootstrapFromEnv(ctx, q3, "ghost@y.vn", discard()); err != nil {
		t.Fatal(err)
	}
}

func TestGeneratePassword(t *testing.T) {
	a, b := admin.GeneratePassword(), admin.GeneratePassword()
	if len(a) != 20 || a == b {
		t.Fatalf("bad passwords %q %q", a, b)
	}
}

func TestDeletedAdminIsIgnored(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	q := env.Queries
	ctx := context.Background()
	gone := mkUser(t, q, "gone@y.vn", "Gone", "admin")
	if _, err := env.Pool.Exec(ctx, `UPDATE users SET deleted_at = now() WHERE id = $1`, gone.ID); err != nil {
		t.Fatal(err)
	}
	if n, err := q.CountAdmins(ctx); err != nil || n != 0 {
		t.Fatalf("CountAdmins = %d, %v; a deleted admin does not count", n, err)
	}
	if err := admin.Promote(ctx, q, "gone@y.vn"); err == nil {
		t.Fatal("promoting a deleted account must fail")
	}
	// With no live admin, bootstrap promotes the configured verified user.
	next := mkUser(t, q, "next@y.vn", "Next", "player")
	if err := q.MarkEmailVerified(ctx, store.MarkEmailVerifiedParams{ID: next.ID, At: pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}}); err != nil {
		t.Fatal(err)
	}
	if err := admin.BootstrapFromEnv(ctx, q, "next@y.vn", discard()); err != nil {
		t.Fatal(err)
	}
	if u, _ := q.GetUserByEmail(ctx, "next@y.vn"); u.Role != "admin" {
		t.Fatalf("role = %s, want admin", u.Role)
	}
}

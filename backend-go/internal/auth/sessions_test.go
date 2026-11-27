package auth_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/apperr"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time          { return c.t }
func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newUser(t *testing.T, env *testenv.Env, name string) uuid.UUID {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	_, err := env.Queries.CreateUser(context.Background(), store.CreateUserParams{
		ID:          pgtype.UUID{Bytes: id, Valid: true},
		Email:       name + "@example.com",
		DisplayName: name,
		Role:        "player",
		Avatar:      "pawn",
	})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func setup(t *testing.T) (*testenv.Env, *auth.Sessions, *fakeClock, uuid.UUID) {
	t.Helper()
	env := testenv.New(t)
	clk := &fakeClock{t: time.Now().UTC().Truncate(time.Second)}
	return env, auth.NewSessions(env.Queries, clk.now), clk, newUser(t, env, "alice")
}

func TestSessionLifecycle(t *testing.T) {
	_, s, clk, uid := setup(t)
	ctx := context.Background()

	raw, sid, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "203.0.113.7")
	if err != nil {
		t.Fatal(err)
	}
	p, _, err := s.Authenticate(ctx, raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.UserID != uid || p.SessionID != sid || p.Role != auth.RolePlayer {
		t.Fatalf("principal = %+v", p)
	}

	clk.advance(31 * 24 * time.Hour)
	if _, _, err := s.Authenticate(ctx, raw); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("expired err = %v", err)
	}

	raw2, sid2, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Revoke(ctx, uid, sid2); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Authenticate(ctx, raw2); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("revoked err = %v", err)
	}
	if _, _, err := s.Authenticate(ctx, "garbage"); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("unknown err = %v", err)
	}
}

func TestRevokeNoMatch(t *testing.T) {
	env, s, _, uid := setup(t)
	ctx := context.Background()
	_, sid, _ := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	other := newUser(t, env, "bob")
	if err := s.Revoke(ctx, other, sid); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("other user's session: %v", err)
	}
	if err := s.Revoke(ctx, uid, sid); err != nil {
		t.Fatal(err)
	}
	if err := s.Revoke(ctx, uid, sid); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("already revoked: %v", err)
	}
	if err := s.Revoke(ctx, uid, uuid.New()); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("unknown: %v", err)
	}
}

func TestRevokeAllAndList(t *testing.T) {
	_, s, _, uid := setup(t)
	ctx := context.Background()
	rawA, sidA, _ := s.Create(ctx, uid, auth.ScopePlayer, "a", "")
	rawB, _, _ := s.Create(ctx, uid, auth.ScopePlayer, "b", "")
	list, err := s.List(ctx, uid)
	if err != nil || len(list) != 2 {
		t.Fatalf("list = %d, %v", len(list), err)
	}
	if err := s.RevokeAll(ctx, uid, &sidA); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Authenticate(ctx, rawA); err != nil {
		t.Fatalf("kept session: %v", err)
	}
	if _, _, err := s.Authenticate(ctx, rawB); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("revoked session: %v", err)
	}
	if err := s.RevokeAll(ctx, uid, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Authenticate(ctx, rawA); !errors.Is(err, auth.ErrNoSession) {
		t.Fatalf("after revoke all: %v", err)
	}
}

func TestSessionSlidingTouch(t *testing.T) {
	_, s, clk, uid := setup(t)
	ctx := context.Background()
	raw, _, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range []time.Duration{0, 20 * 24 * time.Hour, 25 * 24 * time.Hour} {
		clk.advance(d)
		if _, _, err := s.Authenticate(ctx, raw); err != nil {
			t.Fatalf("at +%v: %v", d, err)
		}
	}
}

func TestAuthenticateBanned(t *testing.T) {
	env, s, clk, uid := setup(t)
	ctx := context.Background()
	raw, _, _ := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")

	until := clk.now().Add(time.Hour)
	if _, err := env.Pool.Exec(ctx, `UPDATE users SET banned_until=$2, ban_reason='spam' WHERE id=$1`, uid, until); err != nil {
		t.Fatal(err)
	}
	_, _, err := s.Authenticate(ctx, raw)
	var be *auth.BanError
	if !errors.As(err, &be) {
		t.Fatalf("err = %v", err)
	}
	if be.Reason != "spam" || !be.Until.Equal(until) {
		t.Fatalf("ban = %+v", be)
	}

	if _, err := env.Pool.Exec(ctx, `UPDATE users SET banned_until='infinity' WHERE id=$1`, uid); err != nil {
		t.Fatal(err)
	}
	_, _, err = s.Authenticate(ctx, raw)
	if !errors.As(err, &be) || !be.Until.Equal(apperr.Permanent) {
		t.Fatalf("permanent ban = %v", err)
	}

	clk.advance(2 * time.Hour)
	if _, err := env.Pool.Exec(ctx, `UPDATE users SET banned_until=$2 WHERE id=$1`, uid, until); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Authenticate(ctx, raw); err != nil {
		t.Fatalf("expired ban: %v", err)
	}
}

func TestAuthenticateTouchedFlag(t *testing.T) {
	env := testenv.New(t)
	clk := &fakeClock{t: time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)} // far from DB now()
	s := auth.NewSessions(env.Queries, clk.now)
	ctx := context.Background()
	raw, _, err := s.Create(ctx, newUser(t, env, "carol"), auth.ScopePlayer, "ua", "")
	if err != nil {
		t.Fatal(err)
	}
	touch := func() bool {
		_, touched, err := s.Authenticate(ctx, raw)
		if err != nil {
			t.Fatal(err)
		}
		return touched
	}
	if touch() {
		t.Fatal("touched right after create")
	}
	clk.advance(6 * time.Minute)
	if !touch() {
		t.Fatal("expected touch after interval")
	}
	if touch() {
		t.Fatal("second call within interval must not touch")
	}
	clk.advance(4 * time.Minute)
	if touch() {
		t.Fatal("4 min after touch must not touch")
	}
	clk.advance(2 * time.Minute)
	if !touch() {
		t.Fatal("expected touch after another interval")
	}
}

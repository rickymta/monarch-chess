package admin_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/admin"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/testenv"
)

// A staff member's admin-scope socket gets the admin topic; their web-scope
// socket never does.
func TestAdminTopicOnlyForAdminScope(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")

	adminWS := mod.DialAdmin(t)
	webWS := mod.Dial(t)
	if err := newStatsWorker(env, api).Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	if ev := adminWS.WaitFor(t, isAdminStats); ev.Topic != "admin" {
		t.Fatalf("event = %v", ev)
	}
	for _, e := range webWS.Drain(time.Second) {
		if isAdminStats(e) {
			t.Fatalf("web-scope socket of staff received admin event: %v", e)
		}
	}
}

func TestStaffTopicsByScope(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	plain := api.NewPlayer(t, "Plain")
	ctx := context.Background()
	inner := fixedTopics{"game:x"}
	st := admin.StaffTopics{Inner: inner, Queries: env.Queries}

	get := func(id uuid.UUID, sc principal.Scope) []string {
		t.Helper()
		got, err := st.UserTopics(ctx, id, sc)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if got := get(mod.ID, principal.ScopeAdmin); len(got) != 1 || got[0] != realtime.AdminTopic {
		t.Fatalf("staff admin scope = %v, want only admin topic", got)
	}
	if got := get(mod.ID, principal.ScopePlayer); len(got) != 1 || got[0] != "game:x" {
		t.Fatalf("staff player scope = %v, want inner topics only", got)
	}
	if got := get(plain.ID, principal.ScopeAdmin); len(got) != 0 {
		t.Fatalf("non-staff admin scope = %v", got)
	}
	if got := get(plain.ID, principal.ScopePlayer); len(got) != 1 || got[0] != "game:x" {
		t.Fatalf("non-staff player scope = %v", got)
	}
}

type fixedTopics []string

func (f fixedTopics) UserTopics(context.Context, uuid.UUID, principal.Scope) ([]string, error) {
	return f, nil
}

func activeSessionsByScope(t *testing.T, env *testenv.Env, id uuid.UUID) map[string]int {
	t.Helper()
	rows, err := env.Pool.Query(context.Background(),
		`SELECT scope, count(*) FROM sessions WHERE user_id = $1 AND revoked_at IS NULL GROUP BY scope`, id)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var sc string
		var n int
		if err := rows.Scan(&sc, &n); err != nil {
			t.Fatal(err)
		}
		out[sc] = n
	}
	return out
}

// Ban, delete and revoke work by user id, so they end the player session and
// the admin session alike, and close both sockets.
func TestRevocationCoversBothScopes(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	actions := map[string]func(actor, victim *testenv.Player) error{
		"BanUser": func(actor, victim *testenv.Player) error {
			_, err := ban(actor, victim, 24, false)
			return err
		},
		"DeleteUser": func(actor, victim *testenv.Player) error {
			_, err := deleteUser(actor, victim)
			return err
		},
		"RevokeUserSessions": func(actor, victim *testenv.Player) error {
			_, err := actor.Staff.User.RevokeUserSessions(context.Background(),
				connect.NewRequest(&monarchv1.RevokeUserSessionsRequest{UserId: victim.ID.String()}))
			return err
		},
	}
	for name, act := range actions {
		t.Run(name, func(t *testing.T) {
			env := testenv.New(t)
			api := testenv.StartAPI(t, env)
			boss := api.NewPlayer(t, "Boss")
			boss.SetRole(t, "admin")
			victim := api.NewPlayer(t, "Victim", testenv.Verified())
			victim.SetRole(t, "moderator")

			webWS := victim.Dial(t)
			adminWS := victim.DialAdmin(t) // also creates the victim's admin session
			if got := activeSessionsByScope(t, env, victim.ID); got["player"] != 1 || got["admin"] != 1 {
				t.Fatalf("sessions before = %v", got)
			}
			if err := act(boss, victim); err != nil {
				t.Fatal(err)
			}
			if got := activeSessionsByScope(t, env, victim.ID); len(got) != 0 {
				t.Fatalf("sessions after = %v, want none", got)
			}
			if _, err := victim.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{})); err == nil {
				t.Fatal("player session still works")
			}
			if _, err := victim.Staff.Stats.GetDashboard(context.Background(), connect.NewRequest(&monarchv1.GetDashboardRequest{})); err == nil {
				t.Fatal("admin session still works")
			}
			for label, ws := range map[string]*testenv.WS{"web": webWS, "admin": adminWS} {
				start := time.Now()
				ws.Drain(4 * time.Second)
				if time.Since(start) > 3500*time.Millisecond {
					t.Fatalf("%s socket was not closed", label)
				}
			}
		})
	}
}

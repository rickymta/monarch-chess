package admin_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func listUsers(t *testing.T, s *testenv.Player, req *monarchv1.ListUsersRequest) *monarchv1.ListUsersResponse {
	t.Helper()
	res, err := s.Staff.User.ListUsers(context.Background(), connect.NewRequest(req))
	if err != nil {
		t.Fatalf("ListUsers(%v): %v", req, err)
	}
	return res.Msg
}

func userIDs(us []*monarchv1.AdminUser) map[string]bool {
	m := map[string]bool{}
	for _, u := range us {
		m[u.User.Id] = true
	}
	return m
}

func TestListUsers(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	ctx := context.Background()

	staff := api.NewPlayer(t, "Staffer")
	staff.SetRole(t, "moderator")
	alice := api.NewPlayer(t, "Alice")
	bob := api.NewPlayer(t, "Bobby")
	pct := api.NewPlayer(t, "Pct")
	_ = api.NewPlayer(t, "Plain")

	// authorization
	if _, err := alice.Staff.User.ListUsers(ctx, connect.NewRequest(&monarchv1.ListUsersRequest{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player: %v", err)
	}
	if _, err := api.Guest().Staff.User.ListUsers(ctx, connect.NewRequest(&monarchv1.ListUsersRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("guest: %v", err)
	}

	// partial email, case-insensitive, trimmed
	got := listUsers(t, staff, &monarchv1.ListUsersRequest{Query: "  LICE@exam "})
	if len(got.Users) != 1 || got.Users[0].User.Id != alice.ID.String() {
		t.Fatalf("email search: %v", got.Users)
	}
	if got.Users[0].Email != "alice@example.com" {
		t.Fatalf("email = %q", got.Users[0].Email)
	}
	// by display name
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: "obb"})
	if len(got.Users) != 1 || got.Users[0].User.Id != bob.ID.String() {
		t.Fatalf("name search: %v", got.Users)
	}
	// exact uuid
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: bob.ID.String()})
	if len(got.Users) != 1 || got.Users[0].User.Id != bob.ID.String() {
		t.Fatalf("uuid search: %v", got.Users)
	}
	// unknown uuid matches nothing
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: uuid.NewString()})
	if len(got.Users) != 0 || got.Page.Total != 0 {
		t.Fatalf("unknown uuid: %v", got)
	}
	// % and _ are literal characters
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: "%"})
	if len(got.Users) != 0 {
		t.Fatalf("%% must be literal, got %d users", len(got.Users))
	}
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: "P_t"})
	if len(got.Users) != 0 {
		t.Fatalf("_ must be literal, got %d users", len(got.Users))
	}
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: "pct"})
	if len(got.Users) != 1 || got.Users[0].User.Id != pct.ID.String() {
		t.Fatalf("pct search: %v", got.Users)
	}

	// role filter
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Role: monarchv1.Role_ROLE_MODERATOR})
	if len(got.Users) != 1 || got.Users[0].User.Id != staff.ID.String() || got.Users[0].User.Role != monarchv1.Role_ROLE_MODERATOR {
		t.Fatalf("role filter: %v", got.Users)
	}

	// banned_only: one temporary (active), one permanent, one expired
	until := time.Now().UTC().Add(time.Hour)
	mustExec(t, env, `UPDATE users SET banned_until=$2, ban_reason='spam' WHERE id=$1`, alice.ID, until)
	mustExec(t, env, `UPDATE users SET banned_until='infinity', ban_reason='cheat' WHERE id=$1`, bob.ID)
	mustExec(t, env, `UPDATE users SET banned_until=$2 WHERE id=$1`, pct.ID, time.Now().UTC().Add(-time.Hour))
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{BannedOnly: true})
	ids := userIDs(got.Users)
	if len(got.Users) != 2 || !ids[alice.ID.String()] || !ids[bob.ID.String()] {
		t.Fatalf("banned_only: %v", got.Users)
	}
	for _, u := range got.Users {
		switch u.User.Id {
		case alice.ID.String():
			if u.BannedUntil == nil || u.BannedUntil.AsTime().Sub(until).Abs() > time.Second || u.BanReason != "spam" {
				t.Fatalf("alice ban: %v", u)
			}
		case bob.ID.String():
			if u.BannedUntil == nil || !u.BannedUntil.AsTime().Equal(apperr.Permanent) {
				t.Fatalf("bob permanent ban: %v", u.BannedUntil)
			}
		}
	}
	// the expired ban is not reported on the row either
	got = listUsers(t, staff, &monarchv1.ListUsersRequest{Query: "pct"})
	if got.Users[0].BannedUntil != nil {
		t.Fatalf("expired ban shown: %v", got.Users[0].BannedUntil)
	}

	// pagination: 5 users total, newest first
	p1 := listUsers(t, staff, &monarchv1.ListUsersRequest{Page: &monarchv1.PageRequest{Page: 1, PageSize: 2}})
	p2 := listUsers(t, staff, &monarchv1.ListUsersRequest{Page: &monarchv1.PageRequest{Page: 2, PageSize: 2}})
	p3 := listUsers(t, staff, &monarchv1.ListUsersRequest{Page: &monarchv1.PageRequest{Page: 3, PageSize: 2}})
	if p1.Page.Total != 5 || p1.Page.Page != 1 || p1.Page.PageSize != 2 || len(p1.Users) != 2 || len(p2.Users) != 2 || len(p3.Users) != 1 {
		t.Fatalf("pages: %v %v %v", p1, p2, p3)
	}
	if p1.Users[0].User.Id == p2.Users[0].User.Id || p1.Users[0].CreatedAt.AsTime().Before(p1.Users[1].CreatedAt.AsTime()) {
		t.Fatal("ordering/paging wrong")
	}
	// defaults echo the effective values
	def := listUsers(t, staff, &monarchv1.ListUsersRequest{})
	if def.Page.Page != 1 || def.Page.PageSize != 20 || len(def.Users) != 5 {
		t.Fatalf("defaults: %v", def.Page)
	}
}

func mustExec(t *testing.T, env *testenv.Env, sql string, args ...any) {
	t.Helper()
	if _, err := env.Pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("exec %q: %v", sql, err)
	}
}

func TestGetUserProfile(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	ctx := context.Background()

	staff := api.NewPlayer(t, "Staffer")
	staff.SetRole(t, "moderator")
	target := api.NewPlayer(t, "Target", testenv.Verified())
	reporter := api.NewPlayer(t, "Reporter")

	get := func(c testenv.StaffClients, id string) (*monarchv1.GetUserResponse, error) {
		res, err := c.User.GetUser(ctx, connect.NewRequest(&monarchv1.GetUserRequest{UserId: id}))
		if err != nil {
			return nil, err
		}
		return res.Msg, nil
	}

	if _, err := get(reporter.Staff, target.ID.String()); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player: %v", err)
	}
	if _, err := get(api.Guest().Staff, target.ID.String()); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("guest: %v", err)
	}
	if _, err := get(staff.Staff, uuid.NewString()); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("missing user: %v", err)
	}

	target.Grant(t, 150)
	target.Grant(t, 50)
	if _, err := reporter.Report.ReportPlayer(ctx, connect.NewRequest(&monarchv1.ReportPlayerRequest{
		UserId: target.ID.String(), Reason: monarchv1.ReportReason_REPORT_REASON_ABUSE, Details: "rude",
	})); err != nil {
		t.Fatalf("report: %v", err)
	}
	mustExec(t, env, `UPDATE users SET xp = 250 WHERE id = $1`, target.ID)
	mustExec(t, env, `UPDATE reports SET note = 'checked', handled_by = $1, handled_at = now(), status = 'resolved' WHERE target_id = $2`, staff.ID, target.ID)
	banID := uuid.New()
	mustExec(t, env, `INSERT INTO bans (id, user_id, banned_by, reason, until, created_at) VALUES ($1,$2,$3,'old','infinity',now())`,
		banID, target.ID, staff.ID)
	mustExec(t, env, `UPDATE bans SET lifted_at = now(), lifted_by = $2, lift_reason = 'sorry' WHERE id = $1`, banID, staff.ID)
	// a rating row for one category only
	mustExec(t, env, `INSERT INTO ratings (user_id, category, rating, games, updated_at) VALUES ($1,'blitz',1337,4,now())`, target.ID)

	res, err := get(staff.Staff, target.ID.String())
	if err != nil {
		t.Fatalf("GetUser: %v", err)
	}
	u := res.User
	if u.User.Id != target.ID.String() || u.Email != "target@example.com" || !u.EmailVerified || u.Points != 200 {
		t.Fatalf("user: %v", u)
	}
	if u.Xp != 250 || u.Level != 2 { // level 2 costs 100, level 3 another 200
		t.Fatalf("xp/level = %d/%d", u.Xp, u.Level)
	}
	if u.LastSeenAt == nil || time.Since(u.LastSeenAt.AsTime()) > time.Minute {
		t.Fatalf("last_seen_at = %v", u.LastSeenAt)
	}
	if u.BannedUntil != nil {
		t.Fatalf("banned_until = %v", u.BannedUntil)
	}
	ratings := map[monarchv1.RatingCategory]*monarchv1.Rating{}
	for _, r := range u.Ratings {
		ratings[r.Category] = r
	}
	if len(u.Ratings) != 3 ||
		ratings[monarchv1.RatingCategory_RATING_CATEGORY_BULLET].Rating != 1200 || ratings[monarchv1.RatingCategory_RATING_CATEGORY_BULLET].Games != 0 ||
		ratings[monarchv1.RatingCategory_RATING_CATEGORY_RAPID].Rating != 1200 ||
		ratings[monarchv1.RatingCategory_RATING_CATEGORY_BLITZ].Rating != 1337 || ratings[monarchv1.RatingCategory_RATING_CATEGORY_BLITZ].Games != 4 {
		t.Fatalf("ratings: %v", u.Ratings)
	}

	if len(res.Transactions) != 2 || res.Transactions[0].Delta != 50 || res.Transactions[1].Delta != 150 {
		t.Fatalf("transactions: %v", res.Transactions)
	}
	if len(res.Sessions) != 1 || res.Sessions[0].Id == "" || res.Sessions[0].ExpiresAt == nil || res.Sessions[0].RevokedAt != nil {
		t.Fatalf("sessions: %v", res.Sessions)
	}
	if len(res.ReportsAgainst) != 1 {
		t.Fatalf("reports: %v", res.ReportsAgainst)
	}
	r := res.ReportsAgainst[0]
	if r.Reporter.Id != reporter.ID.String() || r.Target.Id != target.ID.String() ||
		r.Reason != monarchv1.ReportReason_REPORT_REASON_ABUSE || r.Status != monarchv1.ReportStatus_REPORT_STATUS_RESOLVED ||
		r.Note != "checked" || r.Details != "rude" || r.HandledBy.GetId() != staff.ID.String() || r.HandledAt == nil {
		t.Fatalf("report: %v", r)
	}
	if len(res.Bans) != 1 {
		t.Fatalf("bans: %v", res.Bans)
	}
	b := res.Bans[0]
	if b.Id != banID.String() || b.BannedBy.Id != staff.ID.String() || b.Reason != "old" || !b.Permanent ||
		b.LiftedAt == nil || b.LiftedBy.GetId() != staff.ID.String() || b.LiftReason != "sorry" {
		t.Fatalf("ban: %v", b)
	}

	// a fresh user: defaults everywhere, no history, never seen => last_seen from the session
	fresh := api.NewPlayer(t, "Fresh")
	res, err = get(staff.Staff, fresh.ID.String())
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Transactions)+len(res.ReportsAgainst)+len(res.Bans) != 0 || len(res.User.Ratings) != 3 || res.User.Level != 1 {
		t.Fatalf("fresh: %v", res)
	}
}

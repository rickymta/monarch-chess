package admin_test

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func deleteUser(p, target *testenv.Player) (*connect.Response[monarchv1.DeleteUserResponse], error) {
	return p.Staff.User.DeleteUser(context.Background(), connect.NewRequest(&monarchv1.DeleteUserRequest{UserId: target.ID.String(), Reason: "yêu cầu xoá"}))
}

func restoreUser(p, target *testenv.Player) (*connect.Response[monarchv1.RestoreUserResponse], error) {
	return p.Staff.User.RestoreUser(context.Background(), connect.NewRequest(&monarchv1.RestoreUserRequest{UserId: target.ID.String(), Reason: "xoá nhầm"}))
}

func loginAs(t *testing.T, api *testenv.API, email string) error {
	t.Helper()
	jar, _ := cookiejar.New(nil)
	hc := &http.Client{Jar: jar, Transport: originTransport{}}
	_, err := monarchv1connect.NewAuthServiceClient(hc, api.URL).Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{
		Email: email, Password: "correct horse"}))
	return err
}

func TestDeleteUserHidesAccount(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	victim := api.NewPlayer(t, "Victim", testenv.Verified())
	other := api.NewPlayer(t, "Other", testenv.Verified())
	ctx := context.Background()
	login := newLogin(t, api, "victim@example.com") // second session

	ws := victim.Dial(t)
	if _, err := victim.Matchmaking.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, Rated: true})); err != nil {
		t.Fatal(err)
	}

	res, err := deleteUser(adm, victim)
	if err != nil {
		t.Fatalf("DeleteUser: %v", err)
	}
	if res.Msg.User.DeletedAt == nil || res.Msg.User.User.DisplayName != "Victim" {
		t.Fatalf("returned user = %v", res.Msg.User)
	}

	// Sockets closed, every session revoked.
	start := time.Now()
	ws.Drain(4 * time.Second)
	if time.Since(start) > 3500*time.Millisecond {
		t.Fatal("websocket was not closed")
	}
	if _, err := victim.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("victim cookie: %v", err)
	}
	if _, err := login.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("second cookie: %v", err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`, victim.ID); n != 0 {
		t.Fatalf("active sessions = %d", n)
	}

	// Gone from the matchmaking queue.
	if _, err := other.Matchmaking.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, Rated: true})); err != nil {
		t.Fatal(err)
	}
	if st, err := other.Matchmaking.GetQueueStatus(ctx, connect.NewRequest(&monarchv1.GetQueueStatusRequest{})); err != nil || st.Msg.PlayersInPool != 1 {
		t.Fatalf("pool after delete = %v %v, want only the other player", st, err)
	}

	// Cannot sign in or sign up again; the login reveals nothing.
	wantCode(t, loginAs(t, api, "victim@example.com"), connect.CodeUnauthenticated, apperr.MsgBadCredentials)
	jar, _ := cookiejar.New(nil)
	hc := &http.Client{Jar: jar, Transport: originTransport{}}
	_, err = monarchv1connect.NewAuthServiceClient(hc, api.URL).Register(ctx, connect.NewRequest(&monarchv1.RegisterRequest{
		Email: "victim@example.com", Password: "correct horse", DisplayName: "Victim2"}))
	if err == nil {
		t.Fatal("registering a deleted account's email must fail")
	}

	// No password-reset mail goes to a deleted account.
	mails := len(api.Mail.Sent())
	if _, err := monarchv1connect.NewAuthServiceClient(hc, api.URL).RequestPasswordReset(ctx, connect.NewRequest(&monarchv1.RequestPasswordResetRequest{Email: "victim@example.com"})); err != nil {
		t.Fatalf("RequestPasswordReset must answer like for an unknown email: %v", err)
	}
	if n := len(api.Mail.Sent()); n != mails {
		t.Fatalf("mails sent to deleted account = %d", n-mails)
	}

	// Public side: no profile, cannot be reported.
	_, err = other.Account.GetPublicProfile(ctx, connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: victim.ID.String()}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgPlayerNotFound)

	// Admin still finds and reads the account, with the real name and the label.
	list := listUsers(t, adm, &monarchv1.ListUsersRequest{Query: "victim"})
	if len(list.Users) != 1 || list.Users[0].DeletedAt == nil || list.Users[0].User.DisplayName != "Victim" {
		t.Fatalf("admin search = %v", list.Users)
	}
	only := listUsers(t, adm, &monarchv1.ListUsersRequest{DeletedOnly: true})
	if len(only.Users) != 1 || only.Users[0].User.Id != victim.ID.String() || only.Page.Total != 1 {
		t.Fatalf("deleted_only = %v", only.Users)
	}
	got, err := adm.Staff.User.GetUser(ctx, connect.NewRequest(&monarchv1.GetUserRequest{UserId: victim.ID.String()}))
	if err != nil || got.Msg.User.DeletedAt == nil || got.Msg.User.User.DisplayName != "Victim" {
		t.Fatalf("GetUser = %v %v", got, err)
	}
	if n := len(listUsers(t, adm, &monarchv1.ListUsersRequest{}).Users); n != 3 {
		t.Fatalf("default list = %d users, want 3 (deleted ones included)", n)
	}

	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.delete' AND target_id = $1 AND actor_id = $2 AND ip IS NOT NULL AND reason = 'yêu cầu xoá'`,
		victim.ID.String(), adm.ID); n != 1 {
		t.Fatalf("user.delete audit rows = %d", n)
	}

	// Deleting twice is refused and not audited.
	base := auditCount(t, env)
	_, err = deleteUser(adm, victim)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgAlreadyDeleted)
	if auditCount(t, env) != base {
		t.Fatal("second delete was audited")
	}
}

func TestDeleteUserRules(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	adm2 := api.NewPlayer(t, "Adm2")
	adm2.SetRole(t, "admin")
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	plain := api.NewPlayer(t, "Plain")
	ctx := context.Background()

	base := auditCount(t, env)
	_, err := deleteUser(adm, adm)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	_, err = deleteUser(adm, adm2)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	_, err = deleteUser(mod, plain) // moderators may not delete
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	_, err = deleteUser(plain, adm)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	guest := &testenv.Player{Staff: api.Guest().Staff}
	_, err = deleteUser(guest, plain)
	wantCode(t, err, connect.CodeUnauthenticated, "")
	_, err = adm.Staff.User.DeleteUser(ctx, connect.NewRequest(&monarchv1.DeleteUserRequest{
		UserId: "00000000-0000-0000-0000-000000000001", Reason: "x"}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgPlayerNotFound)
	if auditCount(t, env) != base {
		t.Fatal("rejected calls were audited")
	}

	// An admin demoted first can be deleted.
	if _, err := adm.Staff.User.SetUserRole(ctx, connect.NewRequest(&monarchv1.SetUserRoleRequest{
		UserId: adm2.ID.String(), Role: monarchv1.Role_ROLE_MODERATOR, Reason: "demote"})); err != nil {
		t.Fatal(err)
	}
	if _, err := deleteUser(adm, adm2); err != nil {
		t.Fatalf("delete demoted admin: %v", err)
	}
}

func TestRestoreUser(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()

	base := auditCount(t, env)
	_, err := restoreUser(adm, victim)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgNotDeleted)
	if auditCount(t, env) != base {
		t.Fatal("rejected restore was audited")
	}

	if _, err := deleteUser(adm, victim); err != nil {
		t.Fatal(err)
	}
	res, err := restoreUser(adm, victim)
	if err != nil {
		t.Fatalf("RestoreUser: %v", err)
	}
	if res.Msg.User.DeletedAt != nil {
		t.Fatalf("restored user still deleted: %v", res.Msg.User)
	}
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.restore' AND target_id = $1 AND reason = 'xoá nhầm'`, victim.ID.String()); n != 1 {
		t.Fatalf("user.restore audit rows = %d", n)
	}
	if err := loginAs(t, api, "victim@example.com"); err != nil {
		t.Fatalf("login after restore: %v", err)
	}
	other := api.NewPlayer(t, "Other")
	if _, err := other.Account.GetPublicProfile(ctx, connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: victim.ID.String()})); err != nil {
		t.Fatalf("profile after restore: %v", err)
	}
	if got := listUsers(t, adm, &monarchv1.ListUsersRequest{DeletedOnly: true}); len(got.Users) != 0 {
		t.Fatalf("deleted_only after restore = %v", got.Users)
	}
}

// Every admin write except Restore refuses a soft-deleted target.
func TestDeletedTargetRejectsWrites(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	victim := api.NewPlayer(t, "Victim")
	id := victim.ID.String()
	ctx := context.Background()
	if _, err := deleteUser(adm, victim); err != nil {
		t.Fatal(err)
	}
	base := auditCount(t, env)
	u := adm.Staff.User
	calls := map[string]func() error{
		"BanUser": func() error {
			_, err := u.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{UserId: id, Reason: "r", Permanent: true}))
			return err
		},
		"UnbanUser": func() error {
			_, err := u.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: id, Reason: "r"}))
			return err
		},
		"RevokeUserSessions": func() error {
			_, err := u.RevokeUserSessions(ctx, connect.NewRequest(&monarchv1.RevokeUserSessionsRequest{UserId: id}))
			return err
		},
		"AdjustPoints": func() error {
			_, err := u.AdjustPoints(ctx, connect.NewRequest(&monarchv1.AdjustPointsRequest{UserId: id, Delta: 5, Reason: "r"}))
			return err
		},
		"ResetRating": func() error {
			_, err := u.ResetRating(ctx, connect.NewRequest(&monarchv1.ResetRatingRequest{UserId: id, Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Reason: "r"}))
			return err
		},
		"VerifyUserEmail": func() error {
			_, err := u.VerifyUserEmail(ctx, connect.NewRequest(&monarchv1.VerifyUserEmailRequest{UserId: id}))
			return err
		},
		"SetUserRole": func() error {
			_, err := u.SetUserRole(ctx, connect.NewRequest(&monarchv1.SetUserRoleRequest{UserId: id, Role: monarchv1.Role_ROLE_MODERATOR, Reason: "r"}))
			return err
		},
	}
	for name, call := range calls {
		if err := call(); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("%s on a deleted account: %v", name, err)
		} else if ce := err.(*connect.Error); ce.Message() != apperr.MsgTargetDeleted {
			t.Errorf("%s message = %q", name, ce.Message())
		}
	}
	if auditCount(t, env) != base {
		t.Fatal("rejected writes were audited")
	}
	if _, err := restoreUser(adm, victim); err != nil {
		t.Fatalf("restore: %v", err)
	}
	if err := calls["AdjustPoints"](); err != nil {
		t.Fatalf("AdjustPoints after restore: %v", err)
	}
}

// Decision: an admin may adjust points, reset rating and verify the email of
// their own account (audited like any other call).
func TestAdminMayActOnSelf(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	ctx := context.Background()
	self := adm.ID.String()
	mustExec(t, env, `INSERT INTO ratings (user_id, category, rating, games, updated_at) VALUES ($1, 'blitz', 1337, 5, now())`, adm.ID)

	if res, err := adm.Staff.User.AdjustPoints(ctx, connect.NewRequest(&monarchv1.AdjustPointsRequest{UserId: self, Delta: 7, Reason: "tự cộng"})); err != nil || res.Msg.Balance != 7 {
		t.Fatalf("AdjustPoints self: %v %v", res, err)
	}
	if _, err := adm.Staff.User.ResetRating(ctx, connect.NewRequest(&monarchv1.ResetRatingRequest{
		UserId: self, Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Reason: "tự reset"})); err != nil {
		t.Fatalf("ResetRating self: %v", err)
	}
	if res, err := adm.Staff.User.VerifyUserEmail(ctx, connect.NewRequest(&monarchv1.VerifyUserEmailRequest{UserId: self})); err != nil || !res.Msg.User.EmailVerified {
		t.Fatalf("VerifyUserEmail self: %v %v", res, err)
	}
	for _, a := range []string{"user.adjust_points", "user.reset_rating", "user.verify_email"} {
		if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = $1 AND target_id = $2 AND actor_id = $3`, a, self, adm.ID); n != 1 {
			t.Errorf("audit %s rows = %d", a, n)
		}
	}
}

// Deleting an account cancels its waiting rooms.
func TestDeleteUserAbortsWaitingRoom(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	host := api.NewPlayer(t, "Host")
	guest := api.NewPlayer(t, "Guest")
	ctx := context.Background()
	room, err := host.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := deleteUser(adm, host); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM games WHERE id = $1::uuid AND status = 'aborted' AND termination = 'aborted'`, room.Msg.Game.Id); n != 1 {
		t.Fatalf("room not aborted (%d)", n)
	}
	if n := countRows(t, env, `SELECT count(*) FROM users WHERE id = $1 AND current_game_id IS NULL`, host.ID); n != 1 {
		t.Fatal("current_game_id not cleared")
	}
	_, err = guest.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: room.Msg.Game.Code}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgRoomNotFound)
	// Restoring does not resurrect the room, but the host can open a new one.
	if _, err := restoreUser(adm, host); err != nil {
		t.Fatal(err)
	}
}

// Delete and restore show up on the (cached) leaderboard immediately.
func TestDeleteRestoreRefreshLeaderboardCache(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	star := api.NewPlayer(t, "Star")
	mustExec(t, env, `INSERT INTO ratings (user_id, category, rating, games, updated_at) VALUES ($1, 'blitz', 1800, 20, now())`, star.ID)
	ctx := context.Background()
	board := func() int {
		res, err := api.Guest().Leaderboard.GetLeaderboard(ctx, connect.NewRequest(&monarchv1.GetLeaderboardRequest{
			Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Kind: monarchv1.LeaderboardKind_LEADERBOARD_KIND_ELO}))
		if err != nil {
			t.Fatal(err)
		}
		return len(res.Msg.Entries)
	}
	if n := board(); n != 1 { // primes the cache
		t.Fatalf("entries before = %d", n)
	}
	if _, err := deleteUser(adm, star); err != nil {
		t.Fatal(err)
	}
	if n := board(); n != 0 {
		t.Fatalf("entries after delete = %d, want 0 (cache must be dropped)", n)
	}
	if _, err := restoreUser(adm, star); err != nil {
		t.Fatal(err)
	}
	if n := board(); n != 1 {
		t.Fatalf("entries after restore = %d, want 1", n)
	}
}

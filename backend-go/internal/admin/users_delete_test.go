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

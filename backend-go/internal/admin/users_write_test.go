package admin_test

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func wantCode(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	if connect.CodeOf(err) != code {
		t.Fatalf("code = %v (err %v), want %v", connect.CodeOf(err), err, code)
	}
	if msg != "" {
		if ce, ok := err.(*connect.Error); !ok || ce.Message() != msg {
			t.Fatalf("message of %v, want %q", err, msg)
		}
	}
}

func countRows(t *testing.T, env *testenv.Env, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := env.Pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func auditCount(t *testing.T, env *testenv.Env) int {
	t.Helper()
	return countRows(t, env, `SELECT count(*) FROM admin_audit_log`)
}

func ban(p *testenv.Player, target *testenv.Player, hours int, permanent bool) (*connect.Response[monarchv1.BanUserResponse], error) {
	req := &monarchv1.BanUserRequest{UserId: target.ID.String(), Reason: "spam", Permanent: permanent}
	if hours != 0 {
		req.Until = timestamppb.New(time.Now().Add(time.Duration(hours) * time.Hour))
	}
	return p.Staff.User.BanUser(context.Background(), connect.NewRequest(req))
}

func TestBanHierarchy(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	mod2 := api.NewPlayer(t, "Mod2")
	mod2.SetRole(t, "moderator")
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	plain := api.NewPlayer(t, "Plain")
	ctx := context.Background()

	base := auditCount(t, env)
	_, err := ban(mod, adm, 24, false)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	_, err = ban(mod, mod2, 24, false)
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	_, err = ban(mod, mod, 24, false)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	// a moderator may not unban or revoke the sessions of a peer either
	_, err = mod.Staff.User.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: mod2.ID.String(), Reason: "x"}))
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	_, err = mod.Staff.User.RevokeUserSessions(ctx, connect.NewRequest(&monarchv1.RevokeUserSessionsRequest{UserId: adm.ID.String()}))
	wantCode(t, err, connect.CodePermissionDenied, apperr.MsgForbidden)
	// unknown target is NotFound, before the hierarchy check
	_, err = mod.Staff.User.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{
		UserId: "00000000-0000-0000-0000-000000000001", Reason: "x", Permanent: true}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgPlayerNotFound)
	if got := auditCount(t, env); got != base {
		t.Fatalf("audit rows grew by %d on rejected calls", got-base)
	}
	// authorization
	_, err = plain.Staff.User.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{UserId: mod.ID.String(), Reason: "x", Permanent: true}))
	wantCode(t, err, connect.CodePermissionDenied, "")
	_, err = api.Guest().Staff.User.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{UserId: mod.ID.String(), Reason: "x", Permanent: true}))
	wantCode(t, err, connect.CodeUnauthenticated, "")
	// an admin may ban a moderator
	if _, err := ban(adm, mod2, 0, true); err != nil {
		t.Fatalf("admin bans moderator: %v", err)
	}
}

func TestBanDisconnectsAndDequeues(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim", testenv.Verified())
	ctx := context.Background()

	ws := victim.Dial(t)
	if _, err := victim.Matchmaking.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, Rated: true})); err != nil {
		t.Fatal(err)
	}
	st, err := victim.Matchmaking.GetQueueStatus(ctx, connect.NewRequest(&monarchv1.GetQueueStatusRequest{}))
	if err != nil || !st.Msg.InQueue {
		t.Fatalf("queue before ban: %v %v", st, err)
	}

	res, err := ban(mod, victim, 24, false)
	if err != nil {
		t.Fatalf("BanUser: %v", err)
	}
	if res.Msg.User.BannedUntil == nil || res.Msg.User.BanReason != "spam" {
		t.Fatalf("returned user = %v", res.Msg.User)
	}

	start := time.Now()
	events := ws.Drain(4 * time.Second)
	if time.Since(start) > 3500*time.Millisecond {
		t.Fatal("websocket was not closed")
	}
	var banned *monarchv1.AccountBanned
	for _, ev := range events {
		if b := ev.GetAccountBanned(); b != nil {
			banned = b
		}
	}
	if banned == nil || banned.Reason != "spam" || banned.Until == nil {
		t.Fatalf("AccountBanned = %v in %v", banned, events)
	}

	// The queue no longer holds the victim (read the queue directly: the
	// banned cookie cannot call GetQueueStatus any more).
	other := api.NewPlayer(t, "Other", testenv.Verified())
	if _, err := other.Matchmaking.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, Rated: true})); err != nil {
		t.Fatal(err)
	}
	ost, err := other.Matchmaking.GetQueueStatus(ctx, connect.NewRequest(&monarchv1.GetQueueStatusRequest{}))
	if err != nil || !ost.Msg.InQueue || ost.Msg.PlayersInPool != 1 {
		t.Fatalf("pool after ban = %v %v, want only the other player", ost, err)
	}

	_, err = victim.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	wantCode(t, err, connect.CodePermissionDenied, "")
	if ce := err.(*connect.Error); ce.Message() == "" || ce.Message() == apperr.MsgForbidden {
		t.Fatalf("GetMe message should carry the ban reason: %q", ce.Message())
	}

	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1 AND lifted_at IS NULL`, victim.ID); n != 1 {
		t.Fatalf("bans rows = %d", n)
	}
	if n := countRows(t, env, `SELECT count(*) FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`, victim.ID); n != 0 {
		t.Fatalf("active sessions = %d", n)
	}
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.ban' AND target_id = $1 AND actor_id = $2 AND ip IS NOT NULL AND reason = 'spam'`,
		victim.ID.String(), mod.ID); n != 1 {
		t.Fatalf("user.ban audit rows with ip = %d", n)
	}
}

func TestUnban(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()

	_, err := mod.Staff.User.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: victim.ID.String(), Reason: "oops"}))
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgNotBanned)

	if _, err := ban(mod, victim, 24, false); err != nil {
		t.Fatal(err)
	}
	res, err := mod.Staff.User.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: victim.ID.String(), Reason: "appeal accepted"}))
	if err != nil {
		t.Fatalf("UnbanUser: %v", err)
	}
	if res.Msg.User.BannedUntil != nil || res.Msg.User.BanReason != "" {
		t.Fatalf("still banned: %v", res.Msg.User)
	}
	if _, err := api.Guest().Staff.User.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: victim.ID.String(), Reason: "x"})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("guest: %v", err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1 AND lifted_at IS NOT NULL AND lifted_by = $2 AND lift_reason = 'appeal accepted'`, victim.ID, mod.ID); n != 1 {
		t.Fatalf("lifted bans = %d", n)
	}
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.unban' AND target_id = $1`, victim.ID.String()); n != 1 {
		t.Fatalf("unban audit rows = %d", n)
	}
	// old sessions stay revoked, but a fresh login works
	if _, err := victim.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("old cookie after unban: %v", err)
	}
	login := newLogin(t, api, "victim@example.com")
	if _, err := login.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{})); err != nil {
		t.Fatalf("GetMe after re-login: %v", err)
	}
}

func TestBanUntilPast(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim")
	base := auditCount(t, env)

	_, err := ban(mod, victim, -1, false)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgBanUntilPast)
	// permanent=false without until is rejected the same way
	_, err = ban(mod, victim, 0, false)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgBanUntilPast)
	if auditCount(t, env) != base || countRows(t, env, `SELECT count(*) FROM bans`) != 0 {
		t.Fatal("rejected ban left rows behind")
	}
}

func TestBanPermanent(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim")

	res, err := ban(mod, victim, 0, true)
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.User.BannedUntil.AsTime(); got.Year() != 9999 || got.Month() != 12 || got.Day() != 31 {
		t.Fatalf("banned_until = %v", got)
	}
	var inf bool
	if err := env.Pool.QueryRow(context.Background(), `SELECT banned_until = 'infinity' FROM users WHERE id = $1`, victim.ID).Scan(&inf); err != nil || !inf {
		t.Fatalf("users.banned_until infinity = %v, %v", inf, err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1 AND until = 'infinity'`, victim.ID); n != 1 {
		t.Fatalf("bans rows = %d", n)
	}
	// banning again overwrites the deadline and records a second row
	if _, err := ban(mod, victim, 24, false); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1`, victim.ID); n != 2 {
		t.Fatalf("bans rows after re-ban = %d", n)
	}
	// unban lifts every open row, not just the newest
	if _, err := mod.Staff.User.UnbanUser(context.Background(), connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: victim.ID.String(), Reason: "done"})); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1 AND lifted_at IS NULL`, victim.ID); n != 0 {
		t.Fatalf("open bans after unban = %d", n)
	}
}

func TestRevokeUserSessions(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()
	login := newLogin(t, api, "victim@example.com") // second session

	res, err := mod.Staff.User.RevokeUserSessions(ctx, connect.NewRequest(&monarchv1.RevokeUserSessionsRequest{UserId: victim.ID.String()}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Revoked != 2 {
		t.Fatalf("revoked = %d, want 2", res.Msg.Revoked)
	}
	if _, err := victim.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("victim cookie: %v", err)
	}
	if _, err := login.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("second cookie: %v", err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.revoke_sessions' AND target_id = $1`, victim.ID.String()); n != 1 {
		t.Fatalf("audit rows = %d", n)
	}
}

func TestAdjustPoints(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()
	adjust := func(p *testenv.Player, delta int64) (*connect.Response[monarchv1.AdjustPointsResponse], error) {
		return p.Staff.User.AdjustPoints(ctx, connect.NewRequest(&monarchv1.AdjustPointsRequest{UserId: victim.ID.String(), Delta: delta, Reason: "event"}))
	}

	ws := victim.Dial(t)
	res, err := adjust(adm, 50)
	if err != nil || res.Msg.Balance != 50 {
		t.Fatalf("+50 = %v, %v", res, err)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetPointsChanged() != nil })
	if pc := ev.GetPointsChanged(); pc.Delta != 50 || pc.Balance != 50 {
		t.Fatalf("PointsChanged = %v", pc)
	}
	if n := countRows(t, env, `SELECT count(*) FROM point_transactions WHERE user_id = $1 AND reason = 'admin_adjust' AND delta = 50 AND created_by = $2`, victim.ID, adm.ID); n != 1 {
		t.Fatalf("ledger rows = %d", n)
	}
	_, err = adjust(adm, -60)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgBalanceNegative)
	_, err = adjust(adm, 0)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	_, err = adjust(adm, 1_000_001)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	if res, err := adjust(adm, -50); err != nil || res.Msg.Balance != 0 {
		t.Fatalf("-50 = %v, %v", res, err)
	}
	_, err = adjust(mod, 10)
	wantCode(t, err, connect.CodePermissionDenied, "")
	_, err = adjust(victim, 10)
	wantCode(t, err, connect.CodePermissionDenied, "")
	_, err = adjust(&testenv.Player{Staff: api.Guest().Staff}, 10)
	wantCode(t, err, connect.CodeUnauthenticated, "")
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.adjust_points' AND target_id = $1`, victim.ID.String()); n != 2 {
		t.Fatalf("audit rows = %d, want 2", n)
	}
}

func TestResetRating(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()
	if _, err := env.Pool.Exec(ctx, `INSERT INTO ratings (user_id, category, rating, games, updated_at) VALUES ($1, 'blitz', 1500, 12, now())`, victim.ID); err != nil {
		t.Fatal(err)
	}
	reset := func(c monarchv1.RatingCategory) (*connect.Response[monarchv1.ResetRatingResponse], error) {
		return adm.Staff.User.ResetRating(ctx, connect.NewRequest(&monarchv1.ResetRatingRequest{UserId: victim.ID.String(), Category: c, Reason: "cheating"}))
	}
	_, err := reset(monarchv1.RatingCategory_RATING_CATEGORY_UNSPECIFIED)
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("unspecified category: %v", err)
	}
	res, err := reset(monarchv1.RatingCategory_RATING_CATEGORY_BLITZ)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range res.Msg.User.Ratings {
		if r.Rating != 1200 || r.Games != 0 {
			t.Fatalf("rating after reset = %v", r)
		}
	}
	// a category the user never played is created at the initial rating
	if _, err := reset(monarchv1.RatingCategory_RATING_CATEGORY_RAPID); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM ratings WHERE user_id = $1 AND rating = 1200 AND games = 0`, victim.ID); n != 2 {
		t.Fatalf("ratings rows = %d", n)
	}
	var before, after string
	if err := env.Pool.QueryRow(ctx, `SELECT before::text, after::text FROM admin_audit_log WHERE action = 'user.reset_rating' ORDER BY created_at LIMIT 1`).Scan(&before, &after); err != nil {
		t.Fatal(err)
	}
	if before == "" || after == "" || before == after {
		t.Fatalf("audit before/after = %s / %s", before, after)
	}
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.reset_rating'`); n != 1 {
		t.Fatalf("reset audit rows = %d, want 1 (the no-op reset is not audited)", n)
	}
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	_, err = mod.Staff.User.ResetRating(ctx, connect.NewRequest(&monarchv1.ResetRatingRequest{UserId: victim.ID.String(), Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Reason: "x"}))
	wantCode(t, err, connect.CodePermissionDenied, "")
}

func TestVerifyUserEmail(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()
	verify := func() *monarchv1.AdminUser {
		res, err := adm.Staff.User.VerifyUserEmail(ctx, connect.NewRequest(&monarchv1.VerifyUserEmailRequest{UserId: victim.ID.String()}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.User
	}
	if !verify().EmailVerified {
		t.Fatal("not verified")
	}
	if !verify().EmailVerified {
		t.Fatal("second call should still return the verified user")
	}
	if n := countRows(t, env, `SELECT count(*) FROM admin_audit_log WHERE action = 'user.verify_email' AND target_id = $1`, victim.ID.String()); n != 1 {
		t.Fatalf("audit rows = %d, want 1", n)
	}
	_, err := victim.Staff.User.VerifyUserEmail(ctx, connect.NewRequest(&monarchv1.VerifyUserEmailRequest{UserId: victim.ID.String()}))
	wantCode(t, err, connect.CodePermissionDenied, "")
}

func TestSetRoleLastAdmin(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	ctx := context.Background()
	set := func(p *testenv.Player, id string, r monarchv1.Role) error {
		_, err := p.Staff.User.SetUserRole(ctx, connect.NewRequest(&monarchv1.SetUserRoleRequest{UserId: id, Role: r, Reason: "why"}))
		return err
	}
	// the only admin cannot demote themselves
	wantCode(t, set(adm, adm.ID.String(), monarchv1.Role_ROLE_PLAYER), connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	var role string
	if err := env.Pool.QueryRow(ctx, `SELECT role FROM users WHERE id = $1`, adm.ID).Scan(&role); err != nil || role != "admin" {
		t.Fatalf("role = %q, %v", role, err)
	}
	// with a second admin, one may demote the other
	adm2 := api.NewPlayer(t, "Adm2")
	adm2.SetRole(t, "admin")
	if err := set(adm, adm2.ID.String(), monarchv1.Role_ROLE_PLAYER); err != nil {
		t.Fatalf("demote second admin: %v", err)
	}
	// and the remaining one is again the last
	wantCode(t, set(adm, adm.ID.String(), monarchv1.Role_ROLE_MODERATOR), connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	wantCode(t, set(adm, adm2.ID.String(), monarchv1.Role_ROLE_UNSPECIFIED), connect.CodeInvalidArgument, "")
}

func TestSetRoleDisconnects(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	target := api.NewPlayer(t, "Target")
	ctx := context.Background()
	ws := target.Dial(t)

	res, err := adm.Staff.User.SetUserRole(ctx, connect.NewRequest(&monarchv1.SetUserRoleRequest{
		UserId: target.ID.String(), Role: monarchv1.Role_ROLE_MODERATOR, Reason: "promote"}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.User.User.Role != monarchv1.Role_ROLE_MODERATOR {
		t.Fatalf("role = %v", res.Msg.User.User.Role)
	}
	start := time.Now()
	ws.Drain(4 * time.Second)
	if time.Since(start) > 3500*time.Millisecond {
		t.Fatal("websocket was not closed")
	}
	var before, after string
	if err := env.Pool.QueryRow(ctx, `SELECT before->>'role', after->>'role' FROM admin_audit_log WHERE action = 'user.set_role' AND target_id = $1`, target.ID.String()).Scan(&before, &after); err != nil || before != "player" || after != "moderator" {
		t.Fatalf("audit = %q -> %q, %v", before, after, err)
	}
	// the new role is live immediately
	if _, err := target.Staff.User.ListUsers(ctx, connect.NewRequest(&monarchv1.ListUsersRequest{})); err != nil {
		t.Fatalf("new moderator ListUsers: %v", err)
	}
}

type originTransport struct{}

func (originTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", testenv.BrowserOrigin)
	return http.DefaultTransport.RoundTrip(r)
}

type loggedIn struct {
	Account monarchv1connect.AccountServiceClient
}

// newLogin logs in with the testenv default password in a fresh browser.
func newLogin(t *testing.T, api *testenv.API, email string) loggedIn {
	t.Helper()
	jar, _ := cookiejar.New(nil)
	hc := &http.Client{Jar: jar, Transport: originTransport{}}
	if _, err := monarchv1connect.NewAuthServiceClient(hc, api.URL).Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{
		Email: email, Password: "correct horse"})); err != nil {
		t.Fatalf("login %s: %v", email, err)
	}
	return loggedIn{Account: monarchv1connect.NewAccountServiceClient(hc, api.URL)}
}

func TestUserWriteAuthz(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	adm := api.NewPlayer(t, "Adm")
	adm.SetRole(t, "admin")
	plain := api.NewPlayer(t, "Plain")
	guest := &testenv.Player{Staff: api.Guest().Staff}
	target := api.NewPlayer(t, "Target")
	id := target.ID.String()
	ctx := context.Background()

	calls := []struct {
		name      string
		adminOnly bool
		call      func(p *testenv.Player) error
	}{
		{"BanUser", false, func(p *testenv.Player) error {
			_, err := p.Staff.User.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{UserId: id, Reason: "r", Permanent: true}))
			return err
		}},
		{"UnbanUser", false, func(p *testenv.Player) error {
			_, err := p.Staff.User.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: id, Reason: "r"}))
			return err
		}},
		{"RevokeUserSessions", false, func(p *testenv.Player) error {
			_, err := p.Staff.User.RevokeUserSessions(ctx, connect.NewRequest(&monarchv1.RevokeUserSessionsRequest{UserId: id}))
			return err
		}},
		{"AdjustPoints", true, func(p *testenv.Player) error {
			_, err := p.Staff.User.AdjustPoints(ctx, connect.NewRequest(&monarchv1.AdjustPointsRequest{UserId: id, Delta: 1, Reason: "r"}))
			return err
		}},
		{"ResetRating", true, func(p *testenv.Player) error {
			_, err := p.Staff.User.ResetRating(ctx, connect.NewRequest(&monarchv1.ResetRatingRequest{UserId: id, Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, Reason: "r"}))
			return err
		}},
		{"VerifyUserEmail", true, func(p *testenv.Player) error {
			_, err := p.Staff.User.VerifyUserEmail(ctx, connect.NewRequest(&monarchv1.VerifyUserEmailRequest{UserId: id}))
			return err
		}},
		{"DeleteUser", true, func(p *testenv.Player) error {
			_, err := p.Staff.User.DeleteUser(ctx, connect.NewRequest(&monarchv1.DeleteUserRequest{UserId: id, Reason: "r"}))
			return err
		}},
		{"RestoreUser", true, func(p *testenv.Player) error {
			_, err := p.Staff.User.RestoreUser(ctx, connect.NewRequest(&monarchv1.RestoreUserRequest{UserId: id, Reason: "r"}))
			return err
		}},
		{"SetUserRole", true, func(p *testenv.Player) error {
			_, err := p.Staff.User.SetUserRole(ctx, connect.NewRequest(&monarchv1.SetUserRoleRequest{UserId: id, Role: monarchv1.Role_ROLE_PLAYER, Reason: "r"}))
			return err
		}},
	}
	for _, c := range calls {
		if got := connect.CodeOf(c.call(guest)); got != connect.CodeUnauthenticated {
			t.Errorf("%s guest: %v", c.name, got)
		}
		if got := connect.CodeOf(c.call(plain)); got != connect.CodePermissionDenied {
			t.Errorf("%s player: %v", c.name, got)
		}
		if c.adminOnly {
			if got := connect.CodeOf(c.call(mod)); got != connect.CodePermissionDenied {
				t.Errorf("%s moderator: %v", c.name, got)
			}
		} else if got := connect.CodeOf(c.call(mod)); got == connect.CodePermissionDenied || got == connect.CodeUnauthenticated {
			t.Errorf("%s moderator denied: %v", c.name, got)
		}
		if got := connect.CodeOf(c.call(adm)); got == connect.CodePermissionDenied || got == connect.CodeUnauthenticated {
			t.Errorf("%s admin denied: %v", c.name, got)
		}
	}
}

func TestUnbanKeepsExpiredBanUnlifted(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	clock := testenv.NewClock(time.Now().UTC().Truncate(time.Second))
	env := testenv.New(t)
	api := testenv.StartAPI(t, env, testenv.WithClock(clock.Now))
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	victim := api.NewPlayer(t, "Victim")
	ctx := context.Background()
	banFor := func(d time.Duration) {
		t.Helper()
		if _, err := mod.Staff.User.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{
			UserId: victim.ID.String(), Reason: "spam", Until: timestamppb.New(clock.Now().Add(d))})); err != nil {
			t.Fatal(err)
		}
	}

	banFor(time.Hour)
	clock.Advance(2 * time.Hour) // first ban expires on its own
	banFor(time.Hour)
	if _, err := mod.Staff.User.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{
		UserId: victim.ID.String(), Reason: "appeal"})); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1 AND lifted_at IS NOT NULL`, victim.ID); n != 1 {
		t.Fatalf("lifted bans = %d, want 1 (only the active one)", n)
	}
	if n := countRows(t, env, `SELECT count(*) FROM bans WHERE user_id = $1 AND lifted_at IS NULL`, victim.ID); n != 1 {
		t.Fatalf("expired ban must stay unlifted, open bans = %d", n)
	}
}

package auth_test

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/testenv"
)

func TestRequestScope(t *testing.T) {
	adminHdr := http.Header{auth.ScopeHeader: {"admin"}}
	cases := []struct {
		name string
		proc string
		h    http.Header
		want principal.Scope
	}{
		{"player rpc, no header", monarchv1connect.AccountServiceGetMeProcedure, http.Header{}, principal.ScopePlayer},
		{"player rpc, admin header", monarchv1connect.AccountServiceGetMeProcedure, adminHdr, principal.ScopeAdmin},
		{"admin rpc, no header", monarchv1connect.AdminUserServiceListUsersProcedure, http.Header{}, principal.ScopeAdmin},
		{"admin rpc, player header", monarchv1connect.AdminStatsServiceGetDashboardProcedure, http.Header{auth.ScopeHeader: {"player"}}, principal.ScopeAdmin},
		{"unknown header value", monarchv1connect.AccountServiceGetMeProcedure, http.Header{auth.ScopeHeader: {"root"}}, principal.ScopePlayer},
	}
	for _, c := range cases {
		if got := auth.RequestScope(c.proc, c.h); got != c.want {
			t.Errorf("%s: scope = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestCookieNames(t *testing.T) {
	if auth.CookieNameFor(principal.ScopePlayer) != "monarch_session" || auth.CookieNameFor(principal.ScopeAdmin) != "monarch_admin_session" {
		t.Fatal("cookie names changed")
	}
	for _, sc := range []principal.Scope{principal.ScopePlayer, principal.ScopeAdmin} {
		c := auth.SessionCookie(sc, "tok", true)
		if c.Name != auth.CookieNameFor(sc) || c.Path != "/" || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.MaxAge != int(auth.SessionTTL/time.Second) {
			t.Errorf("%s cookie = %v", sc, c)
		}
		if cc := auth.ClearSessionCookie(sc, true); cc.Name != c.Name || cc.MaxAge != -1 {
			t.Errorf("%s clear cookie = %v", sc, cc)
		}
	}
}

type stubStats struct {
	monarchv1connect.UnimplementedAdminStatsServiceHandler
	got *auth.Principal
}

func (s *stubStats) GetDashboard(ctx context.Context, _ *connect.Request[monarchv1.GetDashboardRequest]) (*connect.Response[monarchv1.GetDashboardResponse], error) {
	if p, ok := auth.PrincipalFrom(ctx); ok {
		s.got = &p
	}
	return connect.NewResponse(&monarchv1.GetDashboardResponse{}), nil
}

// scopeServer serves GetMe (account stub) and GetDashboard (admin stub)
// behind the auth interceptor.
func scopeServer(t *testing.T, s *auth.Sessions, public map[string]bool) (*stubAccount, monarchv1connect.AccountServiceClient, monarchv1connect.AdminStatsServiceClient) {
	t.Helper()
	acc := &stubAccount{}
	ic := connect.WithInterceptors(auth.NewInterceptor(s, public, false))
	mux := http.NewServeMux()
	mux.Handle(monarchv1connect.NewAccountServiceHandler(acc, ic))
	mux.Handle(monarchv1connect.NewAdminStatsServiceHandler(&stubStats{}, ic))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return acc, monarchv1connect.NewAccountServiceClient(srv.Client(), srv.URL), monarchv1connect.NewAdminStatsServiceClient(srv.Client(), srv.URL)
}

func getMe(c monarchv1connect.AccountServiceClient, hdr map[string]string) error {
	req := connect.NewRequest(&monarchv1.GetMeRequest{})
	for k, v := range hdr {
		req.Header().Set(k, v)
	}
	_, err := c.GetMe(context.Background(), req)
	return err
}

func dashboard(c monarchv1connect.AdminStatsServiceClient, hdr map[string]string) error {
	req := connect.NewRequest(&monarchv1.GetDashboardRequest{})
	for k, v := range hdr {
		req.Header().Set(k, v)
	}
	_, err := c.GetDashboard(context.Background(), req)
	return err
}

func TestInterceptorScopes(t *testing.T) {
	_, s, _, uid := setup(t)
	ctx := context.Background()
	player, _, err := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	if err != nil {
		t.Fatal(err)
	}
	adminTok, _, err := s.Create(ctx, uid, auth.ScopeAdmin, "ua", "")
	if err != nil {
		t.Fatal(err)
	}
	adm := map[string]string{auth.ScopeHeader: "admin"}
	cookie := func(name, v string, extra map[string]string) map[string]string {
		m := map[string]string{"Cookie": name + "=" + v}
		for k, x := range extra {
			m[k] = x
		}
		return m
	}
	bearer := func(v string, extra map[string]string) map[string]string {
		m := map[string]string{"Authorization": "Bearer " + v}
		for k, x := range extra {
			m[k] = x
		}
		return m
	}
	acc, me, stats := scopeServer(t, s, auth.PublicProcedures)
	loginReq := func(err error) {
		t.Helper()
		wantErr(t, err, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}

	t.Run("admin cookie serves Admin* with no header", func(t *testing.T) {
		if err := dashboard(stats, cookie(auth.AdminCookieName, adminTok, nil)); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("player cookie ignored for Admin*", func(t *testing.T) {
		loginReq(dashboard(stats, cookie(auth.CookieName, player, nil)))
		loginReq(dashboard(stats, cookie(auth.CookieName, player, adm)))
	})
	t.Run("player bearer on Admin*", func(t *testing.T) {
		loginReq(dashboard(stats, bearer(player, nil)))
		loginReq(dashboard(stats, bearer(player, adm)))
	})
	t.Run("admin bearer on Admin*", func(t *testing.T) {
		if err := dashboard(stats, bearer(adminTok, nil)); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("admin cookie only used with scope admin", func(t *testing.T) {
		loginReq(getMe(me, cookie(auth.AdminCookieName, adminTok, nil))) // GetMe is not public here: no player cookie
		acc.got, acc.calls = nil, 0
		if err := getMe(me, cookie(auth.AdminCookieName, adminTok, adm)); err != nil {
			t.Fatal(err)
		}
		if acc.got == nil || acc.got.Scope != principal.ScopeAdmin || acc.got.UserID != uid {
			t.Fatalf("principal = %+v", acc.got)
		}
	})
	t.Run("both cookies, scope picks the cookie", func(t *testing.T) {
		both := func(extra map[string]string) map[string]string {
			m := map[string]string{"Cookie": auth.CookieName + "=" + player + "; " + auth.AdminCookieName + "=" + adminTok}
			for k, x := range extra {
				m[k] = x
			}
			return m
		}
		if err := getMe(me, both(nil)); err != nil || acc.got.Scope != principal.ScopePlayer {
			t.Fatalf("player: err=%v got=%+v", err, acc.got)
		}
		if err := getMe(me, both(adm)); err != nil || acc.got.Scope != principal.ScopeAdmin {
			t.Fatalf("admin: err=%v got=%+v", err, acc.got)
		}
	})
	t.Run("player session with admin header is a mismatch", func(t *testing.T) {
		loginReq(getMe(me, bearer(player, adm)))
	})
	t.Run("admin session on a player procedure", func(t *testing.T) {
		loginReq(getMe(me, bearer(adminTok, nil)))
	})
}

type stubAuth struct {
	monarchv1connect.UnimplementedAuthServiceHandler
	got *auth.Principal
}

func (s *stubAuth) ListSessions(ctx context.Context, _ *connect.Request[monarchv1.ListSessionsRequest]) (*connect.Response[monarchv1.ListSessionsResponse], error) {
	s.got = nil
	if p, ok := auth.PrincipalFrom(ctx); ok {
		s.got = &p
	}
	return connect.NewResponse(&monarchv1.ListSessionsResponse{}), nil
}

func TestInterceptorAdminSessionOnNonAllowListed(t *testing.T) {
	_, s, _, uid := setup(t)
	adminTok, _, _ := s.Create(context.Background(), uid, auth.ScopeAdmin, "ua", "")
	hdr := map[string]string{auth.ScopeHeader: "admin", "Authorization": "Bearer " + adminTok}
	for _, p := range []string{
		monarchv1connect.AuthServiceLoginProcedure, monarchv1connect.AuthServiceLogoutProcedure,
		monarchv1connect.AccountServiceGetMeProcedure, monarchv1connect.RealtimeServiceIssueTicketProcedure,
		monarchv1connect.SystemServiceGetSystemStatusProcedure,
	} {
		if !auth.AdminScopeProcedures[p] {
			t.Errorf("%s must be allow-listed", p)
		}
	}
	if len(auth.AdminScopeProcedures) != 5 {
		t.Errorf("allow-list has %d entries, want 5", len(auth.AdminScopeProcedures))
	}
	call := func(public map[string]bool) (*stubAuth, error) {
		st := &stubAuth{}
		mux := http.NewServeMux()
		mux.Handle(monarchv1connect.NewAuthServiceHandler(st, connect.WithInterceptors(auth.NewInterceptor(s, public, false))))
		srv := httptest.NewServer(mux)
		defer srv.Close()
		req := connect.NewRequest(&monarchv1.ListSessionsRequest{})
		for k, v := range hdr {
			req.Header().Set(k, v)
		}
		_, err := monarchv1connect.NewAuthServiceClient(srv.Client(), srv.URL).ListSessions(context.Background(), req)
		return st, err
	}
	// Not public, not allow-listed: a valid admin session is still refused.
	_, err := call(map[string]bool{})
	wantErr(t, err, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	// Public, not allow-listed: runs as a guest.
	st, err := call(map[string]bool{monarchv1connect.AuthServiceListSessionsProcedure: true})
	if err != nil || st.got != nil {
		t.Fatalf("public: err=%v principal=%+v", err, st.got)
	}
}

func TestInterceptorAdminScopeOnPublicProcedure(t *testing.T) {
	_, s, _, uid := setup(t)
	ctx := context.Background()
	player, _, _ := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	// GetMe is made public here to check a scope mismatch on a public procedure.
	acc, me, _ := scopeServer(t, s, map[string]bool{monarchv1connect.AccountServiceGetMeProcedure: true})
	// Admin header with a player session on a public procedure runs as guest.
	if err := getMe(me, map[string]string{"Authorization": "Bearer " + player, auth.ScopeHeader: "admin"}); err != nil {
		t.Fatal(err)
	}
	if acc.got != nil {
		t.Fatalf("mismatched scope must run as guest, got %+v", acc.got)
	}
	// Plain player on the same public procedure keeps its principal.
	if err := getMe(me, map[string]string{"Authorization": "Bearer " + player}); err != nil || acc.got == nil || acc.got.Scope != principal.ScopePlayer {
		t.Fatalf("player: err=%v got=%+v", err, acc.got)
	}
}

func TestInterceptorSlidingCookiePerScope(t *testing.T) {
	_, s, clk, uid := setup(t)
	ctx := context.Background()
	adminTok, _, _ := s.Create(ctx, uid, auth.ScopeAdmin, "ua", "")
	playerTok, _, _ := s.Create(ctx, uid, auth.ScopePlayer, "ua", "")
	_, me, stats := scopeServer(t, s, auth.PublicProcedures)
	clk.advance(6 * time.Minute)

	req := connect.NewRequest(&monarchv1.GetDashboardRequest{})
	req.Header().Set("Cookie", auth.AdminCookieName+"="+adminTok)
	resp, err := stats.GetDashboard(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	c := resp.Header().Get("Set-Cookie")
	if !strings.HasPrefix(c, auth.AdminCookieName+"="+adminTok) {
		t.Fatalf("admin refresh cookie = %q", c)
	}

	mreq := connect.NewRequest(&monarchv1.GetMeRequest{})
	mreq.Header().Set("Cookie", auth.CookieName+"="+playerTok)
	mresp, err := me.GetMe(ctx, mreq)
	if err != nil {
		t.Fatal(err)
	}
	if c := mresp.Header().Get("Set-Cookie"); !strings.HasPrefix(c, auth.CookieName+"="+playerTok) {
		t.Fatalf("player refresh cookie = %q", c)
	}
}

// --- full stack ---

type scopeRT struct {
	admin bool
	next  http.RoundTripper
}

func (s scopeRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", testenv.BrowserOrigin)
	if s.admin {
		r.Header.Set(auth.ScopeHeader, "admin")
	}
	return s.next.RoundTrip(r)
}

// browserPair is one browser (one cookie jar) running the web app and the
// admin app: the admin one adds X-Monarch-Scope to every request.
type browserPair struct {
	jar                http.CookieJar
	webAuth, adminAuth monarchv1connect.AuthServiceClient
	webMe, adminMe     monarchv1connect.AccountServiceClient
	adminStats         monarchv1connect.AdminStatsServiceClient
	webHC, adminHC     *http.Client
	baseURL            string
}

func newBrowser(a *testenv.API) *browserPair {
	jar, _ := cookiejar.New(nil)
	web := &http.Client{Jar: jar, Transport: scopeRT{false, http.DefaultTransport}}
	adm := &http.Client{Jar: jar, Transport: scopeRT{true, http.DefaultTransport}}
	return &browserPair{
		jar: jar, baseURL: a.URL, webHC: web, adminHC: adm,
		webAuth: monarchv1connect.NewAuthServiceClient(web, a.URL), adminAuth: monarchv1connect.NewAuthServiceClient(adm, a.URL),
		webMe: monarchv1connect.NewAccountServiceClient(web, a.URL), adminMe: monarchv1connect.NewAccountServiceClient(adm, a.URL),
		adminStats: monarchv1connect.NewAdminStatsServiceClient(adm, a.URL),
	}
}

func (b *browserPair) cookieNames() map[string]bool {
	u, _ := url.Parse(b.baseURL)
	m := map[string]bool{}
	for _, c := range b.jar.Cookies(u) {
		m[c.Name] = true
	}
	return m
}

func login(c monarchv1connect.AuthServiceClient, email string) (*connect.Response[monarchv1.LoginResponse], error) {
	return c.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: email, Password: "correct horse"}))
}

func meEmail(t *testing.T, c monarchv1connect.AccountServiceClient) (string, error) {
	t.Helper()
	res, err := c.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		return "", err
	}
	return res.Msg.Me.Email, nil
}

func mkUser(t *testing.T, a *testenv.API, name, role string) string {
	t.Helper()
	email := strings.ToLower(name) + "@example.com"
	register(t, browser(a, a.NewClient()), email, name)
	if role != "player" {
		if _, err := a.Env.Pool.Exec(context.Background(), `UPDATE users SET role = $2 WHERE email = $1`, email, role); err != nil {
			t.Fatal(err)
		}
	}
	return email
}

func setCookies(res interface{ Header() http.Header }) []*http.Cookie {
	return (&http.Response{Header: res.Header()}).Cookies()
}

func TestLoginScopeAdminStaffOnly(t *testing.T) {
	a, _ := start(t)
	player := mkUser(t, a, "Plain", "player")
	mod := mkUser(t, a, "Mod", "moderator")
	adm := mkUser(t, a, "Boss", "admin")

	t.Run("player is refused without cookie or session", func(t *testing.T) {
		b := newBrowser(a)
		before := countSessions(t, a)
		res, err := login(b.adminAuth, player)
		wantErr(t, err, connect.CodePermissionDenied, apperr.MsgStaffOnly)
		if res != nil || len(b.cookieNames()) != 0 {
			t.Fatalf("cookies = %v", b.cookieNames())
		}
		if got := countSessions(t, a); got != before {
			t.Fatalf("sessions %d -> %d", before, got)
		}
		// the same account can still sign in to the web app
		if _, err := login(b.webAuth, player); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("wrong password still reads as bad credentials", func(t *testing.T) {
		b := newBrowser(a)
		_, err := b.adminAuth.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: player, Password: "nope nope nope"}))
		wantErr(t, err, connect.CodeUnauthenticated, apperr.MsgBadCredentials)
	})
	for name, email := range map[string]string{"moderator": mod, "admin": adm} {
		t.Run(name+" gets the admin cookie only", func(t *testing.T) {
			b := newBrowser(a)
			res, err := login(b.adminAuth, email)
			if err != nil {
				t.Fatal(err)
			}
			if res.Msg.SessionToken != "" {
				t.Fatal("browser got a session token")
			}
			names := b.cookieNames()
			if !names[auth.AdminCookieName] || names[auth.CookieName] {
				t.Fatalf("cookies = %v", names)
			}
			if err := dashboard(b.adminStats, nil); err != nil {
				t.Fatalf("admin rpc: %v", err)
			}
		})
	}
	t.Run("native admin login returns a token that works on Admin*", func(t *testing.T) {
		authc, _ := native(a, "")
		req := connect.NewRequest(&monarchv1.LoginRequest{Email: adm, Password: "correct horse"})
		req.Header().Set(auth.ScopeHeader, "admin")
		res, err := authc.Login(context.Background(), req)
		if err != nil || res.Msg.SessionToken == "" {
			t.Fatalf("login: %v %v", res, err)
		}
		hc := &http.Client{Transport: bearerRT{res.Msg.SessionToken}}
		if err := dashboard(monarchv1connect.NewAdminStatsServiceClient(hc, a.URL), nil); err != nil {
			t.Fatal(err)
		}
	})
}

func countSessions(t *testing.T, a *testenv.API) int {
	t.Helper()
	var n int
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM sessions`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestRegisterIgnoresScopeHeader(t *testing.T) {
	a, _ := start(t)
	b := newBrowser(a)
	_, err := b.adminAuth.Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
		Email: "reg@example.com", Password: "correct horse", DisplayName: "Reg",
	}))
	if err != nil {
		t.Fatal(err)
	}
	names := b.cookieNames()
	if !names[auth.CookieName] || names[auth.AdminCookieName] {
		t.Fatalf("cookies = %v", names)
	}
	var scope string
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT scope FROM sessions`).Scan(&scope); err != nil || scope != "player" {
		t.Fatalf("scope = %q, %v", scope, err)
	}
}

func TestLogoutOnlyClearsOwnScope(t *testing.T) {
	a, _ := start(t)
	staff := mkUser(t, a, "Staff", "admin")
	other := mkUser(t, a, "Other", "player")
	ctx := context.Background()

	for _, adminLogout := range []bool{true, false} {
		name := "web logout"
		if adminLogout {
			name = "admin logout"
		}
		t.Run(name, func(t *testing.T) {
			b := newBrowser(a)
			if _, err := login(b.adminAuth, staff); err != nil {
				t.Fatal(err)
			}
			if _, err := login(b.webAuth, other); err != nil {
				t.Fatal(err)
			}
			if adminLogout {
				res, err := b.adminAuth.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{}))
				if err != nil {
					t.Fatal(err)
				}
				cs := setCookies(res)
				if len(cs) != 1 || cs[0].Name != auth.AdminCookieName || cs[0].MaxAge >= 0 {
					t.Fatalf("Set-Cookie = %v", cs)
				}
				if _, err := meEmail(t, b.adminMe); connect.CodeOf(err) != connect.CodeUnauthenticated {
					t.Fatalf("admin GetMe after logout: %v", err)
				}
				if e, err := meEmail(t, b.webMe); err != nil || e != other {
					t.Fatalf("web GetMe = %q, %v", e, err)
				}
			} else {
				res, err := b.webAuth.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{}))
				if err != nil {
					t.Fatal(err)
				}
				cs := setCookies(res)
				if len(cs) != 1 || cs[0].Name != auth.CookieName || cs[0].MaxAge >= 0 {
					t.Fatalf("Set-Cookie = %v", cs)
				}
				if _, err := meEmail(t, b.webMe); connect.CodeOf(err) != connect.CodeUnauthenticated {
					t.Fatalf("web GetMe after logout: %v", err)
				}
				if e, err := meEmail(t, b.adminMe); err != nil || e != staff {
					t.Fatalf("admin GetMe = %q, %v", e, err)
				}
			}
		})
	}
}

// The scenario this feature exists for: one browser, admin app signed in as A
// and web app signed in as B, at the same time.
func TestSplitSessionsSameCookieJar(t *testing.T) {
	a, _ := start(t)
	A := mkUser(t, a, "Alice", "admin")
	B := mkUser(t, a, "Bob", "player")
	b := newBrowser(a)

	if _, err := login(b.adminAuth, A); err != nil {
		t.Fatal(err)
	}
	if _, err := login(b.webAuth, B); err != nil {
		t.Fatal(err)
	}
	if n := b.cookieNames(); !n[auth.CookieName] || !n[auth.AdminCookieName] {
		t.Fatalf("cookies = %v", n)
	}
	if e, err := meEmail(t, b.adminMe); err != nil || e != A {
		t.Fatalf("admin GetMe = %q, %v; want %q", e, err, A)
	}
	if e, err := meEmail(t, b.webMe); err != nil || e != B {
		t.Fatalf("web GetMe = %q, %v; want %q", e, err, B)
	}
	if err := dashboard(b.adminStats, nil); err != nil {
		t.Fatalf("admin RPC as A: %v", err)
	}

	// Logging out of the web app leaves admin signed in.
	if _, err := b.webAuth.Logout(context.Background(), connect.NewRequest(&monarchv1.LogoutRequest{})); err != nil {
		t.Fatal(err)
	}
	if e, err := meEmail(t, b.adminMe); err != nil || e != A {
		t.Fatalf("admin GetMe after web logout = %q, %v", e, err)
	}
	// Signing in to the web app as someone else does not replace admin either.
	if _, err := login(b.webAuth, B); err != nil {
		t.Fatal(err)
	}
	if e, _ := meEmail(t, b.adminMe); e != A {
		t.Fatalf("admin GetMe = %q, want %q", e, A)
	}
	// And admin logout leaves web signed in.
	if _, err := b.adminAuth.Logout(context.Background(), connect.NewRequest(&monarchv1.LogoutRequest{})); err != nil {
		t.Fatal(err)
	}
	if e, err := meEmail(t, b.webMe); err != nil || e != B {
		t.Fatalf("web GetMe after admin logout = %q, %v", e, err)
	}
	if err := dashboard(b.adminStats, nil); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("admin RPC after logout: %v", err)
	}
}

func TestDemotedStaffLosesAdminRPCButKeepsSession(t *testing.T) {
	a, _ := start(t)
	A := mkUser(t, a, "Alice", "moderator")
	b := newBrowser(a)
	if _, err := login(b.adminAuth, A); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Env.Pool.Exec(context.Background(), `UPDATE users SET role = 'player' WHERE email = $1`, A); err != nil {
		t.Fatal(err)
	}
	if err := dashboard(b.adminStats, nil); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("demoted RPC: %v", err)
	}
}

func TestResetPasswordRevokesBothScopes(t *testing.T) {
	a, c := start(t)
	email := mkUser(t, a, "Reset", "admin")
	ctx := context.Background()
	b := newBrowser(a)
	if _, err := login(b.adminAuth, email); err != nil {
		t.Fatal(err)
	}
	if _, err := login(b.webAuth, email); err != nil {
		t.Fatal(err)
	}
	if err := dashboard(b.adminStats, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := meEmail(t, b.webMe); err != nil {
		t.Fatal(err)
	}

	if _, err := c.RequestPasswordReset(ctx, connect.NewRequest(&monarchv1.RequestPasswordResetRequest{Email: email})); err != nil {
		t.Fatal(err)
	}
	tok := tokenFromMail(t, a, len(a.Mail.Sent())-1)
	if _, err := c.ResetPassword(ctx, connect.NewRequest(&monarchv1.ResetPasswordRequest{Token: tok, NewPassword: "brand new pass"})); err != nil {
		t.Fatal(err)
	}
	if err := dashboard(b.adminStats, nil); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("admin session after reset: %v", err)
	}
	if _, err := meEmail(t, b.webMe); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("web session after reset: %v", err)
	}
	var n int
	if err := a.Env.Pool.QueryRow(ctx, `SELECT count(*) FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1 AND s.revoked_at IS NULL`, email).Scan(&n); err != nil || n != 0 {
		t.Fatalf("active sessions = %d, %v", n, err)
	}
}

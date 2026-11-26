package auth_test

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

// originRT adds an Origin header, simulating a browser.
type originRT struct{ next http.RoundTripper }

func (o originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", testenv.BrowserOrigin)
	return o.next.RoundTrip(r)
}

// bearerRT adds an Authorization header, simulating a native client.
type bearerRT struct{ token string }

func (b bearerRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.token)
	return http.DefaultTransport.RoundTrip(r)
}

func browser(a *testenv.API, c *http.Client) monarchv1connect.AuthServiceClient {
	hc := &http.Client{Jar: c.Jar, Transport: originRT{http.DefaultTransport}}
	return monarchv1connect.NewAuthServiceClient(hc, a.URL)
}

func native(a *testenv.API, token string) (monarchv1connect.AuthServiceClient, monarchv1connect.AccountServiceClient) {
	hc := &http.Client{}
	if token != "" {
		hc.Transport = bearerRT{token}
	}
	return monarchv1connect.NewAuthServiceClient(hc, a.URL), monarchv1connect.NewAccountServiceClient(hc, a.URL)
}

func start(t *testing.T) (*testenv.API, monarchv1connect.AuthServiceClient) {
	t.Helper()
	a := testenv.StartAPI(t, testenv.New(t))
	return a, browser(a, a.HTTP)
}

func register(t *testing.T, c monarchv1connect.AuthServiceClient, email, name string) *monarchv1.RegisterResponse {
	t.Helper()
	res, err := c.Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
		Email: email, Password: "correct horse", DisplayName: name,
	}))
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	return res.Msg
}

func wantErr(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	if connect.CodeOf(err) != code {
		t.Fatalf("code = %v (%v), want %v", connect.CodeOf(err), err, code)
	}
	if msg != "" && !strings.Contains(err.Error(), msg) {
		t.Fatalf("err = %q, want message %q", err, msg)
	}
}

func tokenFromMail(t *testing.T, a *testenv.API, i int) string {
	t.Helper()
	sent := a.Mail.Sent()
	if len(sent) <= i {
		t.Fatalf("only %d mails sent", len(sent))
	}
	for _, f := range strings.Fields(sent[i].Text) {
		if strings.Contains(f, "token=") {
			u, err := url.Parse(f)
			if err != nil {
				t.Fatal(err)
			}
			return u.Query().Get("token")
		}
	}
	t.Fatalf("no link in mail: %q", sent[i].Text)
	return ""
}

func TestRegisterLoginEmailVariants(t *testing.T) {
	a, c := start(t)
	res := register(t, c, " Quan@Example.COM ", "Quan")
	if res.SessionToken != "" {
		t.Fatal("browser must not receive session_token")
	}
	if u, _ := url.Parse(a.URL); len(a.HTTP.Jar.Cookies(u)) != 1 {
		t.Fatalf("cookies = %v", a.HTTP.Jar.Cookies(u))
	}
	c2 := browser(a, a.NewClient())
	if _, err := c2.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{
		Email: "quan@example.com", Password: "correct horse",
	})); err != nil {
		t.Fatalf("login: %v", err)
	}
}

func TestRegisterConcurrentDuplicate(t *testing.T) {
	for _, same := range []string{"email", "name"} {
		t.Run(same, func(t *testing.T) {
			a, _ := start(t)
			const n = 10
			var wg sync.WaitGroup
			errs := make([]error, n)
			for i := 0; i < n; i++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					email, name := "dup@example.com", "Player"+strings.Repeat("x", i)
					if same == "name" {
						email, name = "u"+strings.Repeat("a", i)+"@example.com", "Same Name"
					}
					_, errs[i] = browser(a, a.NewClient()).Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
						Email: email, Password: "correct horse", DisplayName: name,
					}))
				}()
			}
			wg.Wait()
			ok, dup := 0, 0
			for _, err := range errs {
				switch {
				case err == nil:
					ok++
				case connect.CodeOf(err) == connect.CodeAlreadyExists:
					dup++
				default:
					t.Errorf("unexpected: %v", err)
				}
			}
			if ok != 1 || dup != n-1 {
				t.Fatalf("ok=%d dup=%d", ok, dup)
			}
		})
	}
}

func TestLoginWrongPasswordAndUnknownEmailSameError(t *testing.T) {
	a, c := start(t)
	register(t, c, "a@example.com", "Alice")
	c2 := browser(a, a.NewClient())
	_, err1 := c2.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: "a@example.com", Password: "wrong password"}))
	_, err2 := c2.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: "nobody@example.com", Password: "wrong password"}))
	wantErr(t, err1, connect.CodeUnauthenticated, apperr.MsgBadCredentials)
	wantErr(t, err2, connect.CodeUnauthenticated, apperr.MsgBadCredentials)
}

func TestNativeClientGetsToken(t *testing.T) {
	a, c := start(t)
	register(t, c, "n@example.com", "Native")
	nc, _ := native(a, "")
	res, err := nc.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: "n@example.com", Password: "correct horse"}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.SessionToken == "" {
		t.Fatal("native client must receive session_token")
	}
	_, acc := native(a, res.Msg.SessionToken)
	me, err := acc.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatalf("GetMe with bearer token: %v", err)
	}
	if me.Msg.Me.GetEmail() != "n@example.com" || me.Msg.Me.GetUser().GetDisplayName() != "Native" {
		t.Fatalf("me = %v", me.Msg.Me)
	}
}

func TestVerifyEmailFlow(t *testing.T) {
	a, c := start(t)
	register(t, c, "v@example.com", "Verify")
	tok := tokenFromMail(t, a, 0)
	if _, err := c.VerifyEmail(context.Background(), connect.NewRequest(&monarchv1.VerifyEmailRequest{Token: tok})); err != nil {
		t.Fatal(err)
	}
	var verified bool
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT email_verified_at IS NOT NULL FROM users WHERE email='v@example.com'`).Scan(&verified); err != nil || !verified {
		t.Fatalf("verified=%v err=%v", verified, err)
	}
	_, err := c.VerifyEmail(context.Background(), connect.NewRequest(&monarchv1.VerifyEmailRequest{Token: tok}))
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgBadLink)

	_, err = c.ResendVerificationEmail(context.Background(), connect.NewRequest(&monarchv1.ResendVerificationEmailRequest{}))
	wantErr(t, err, connect.CodeFailedPrecondition, "Email đã được xác minh.")
}

func TestResendVerificationEmail(t *testing.T) {
	a, c := start(t)
	register(t, c, "r@example.com", "Resend")
	old := tokenFromMail(t, a, 0)
	if _, err := c.ResendVerificationEmail(context.Background(), connect.NewRequest(&monarchv1.ResendVerificationEmailRequest{})); err != nil {
		t.Fatal(err)
	}
	if len(a.Mail.Sent()) != 2 {
		t.Fatalf("mails = %d", len(a.Mail.Sent()))
	}
	_, err := c.VerifyEmail(context.Background(), connect.NewRequest(&monarchv1.VerifyEmailRequest{Token: old}))
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgBadLink)
	if _, err := c.VerifyEmail(context.Background(), connect.NewRequest(&monarchv1.VerifyEmailRequest{Token: tokenFromMail(t, a, 1)})); err != nil {
		t.Fatal(err)
	}
	// anonymous callers cannot resend
	anon := browser(a, a.NewClient())
	_, err = anon.ResendVerificationEmail(context.Background(), connect.NewRequest(&monarchv1.ResendVerificationEmailRequest{}))
	wantErr(t, err, connect.CodeUnauthenticated, "")
}

func TestResetPasswordRevokesSessionsAndTokenSingleUse(t *testing.T) {
	a, c := start(t)
	register(t, c, "p@example.com", "Reset")
	ctx := context.Background()
	if _, err := c.RequestPasswordReset(ctx, connect.NewRequest(&monarchv1.RequestPasswordResetRequest{Email: "p@example.com"})); err != nil {
		t.Fatal(err)
	}
	tok := tokenFromMail(t, a, 1)
	if _, err := c.ResetPassword(ctx, connect.NewRequest(&monarchv1.ResetPasswordRequest{Token: tok, NewPassword: "brand new pass"})); err != nil {
		t.Fatal(err)
	}
	_, err := c.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	wantErr(t, err, connect.CodeUnauthenticated, "")

	c2 := browser(a, a.NewClient())
	if _, err := c2.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: "p@example.com", Password: "brand new pass"})); err != nil {
		t.Fatalf("login new: %v", err)
	}
	_, err = c2.ResetPassword(ctx, connect.NewRequest(&monarchv1.ResetPasswordRequest{Token: tok, NewPassword: "another pass 1"}))
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgBadLink)

	var verified bool
	if err := a.Env.Pool.QueryRow(ctx, `SELECT email_verified_at IS NOT NULL FROM users WHERE email='p@example.com'`).Scan(&verified); err != nil || !verified {
		t.Fatalf("reset should verify email: %v %v", verified, err)
	}
}

func TestRequestPasswordResetUnknownEmail(t *testing.T) {
	a, c := start(t)
	if _, err := c.RequestPasswordReset(context.Background(), connect.NewRequest(&monarchv1.RequestPasswordResetRequest{Email: "ghost@example.com"})); err != nil {
		t.Fatal(err)
	}
	if n := len(a.Mail.Sent()); n != 0 {
		t.Fatalf("mails = %d", n)
	}
}

func TestSessionsListAndRevoke(t *testing.T) {
	a, c := start(t)
	ctx := context.Background()
	register(t, c, "s@example.com", "Sessions")
	other := browser(a, a.NewClient())
	if _, err := other.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: "s@example.com", Password: "correct horse"})); err != nil {
		t.Fatal(err)
	}
	list, err := c.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	if err != nil || len(list.Msg.Sessions) != 2 {
		t.Fatalf("list = %v, %v", list, err)
	}
	var cur, oth string
	for _, s := range list.Msg.Sessions {
		if s.Current {
			cur = s.Id
		} else {
			oth = s.Id
		}
	}
	if cur == "" || oth == "" {
		t.Fatalf("current marking: %+v", list.Msg.Sessions)
	}
	if _, err := c.RevokeSession(ctx, connect.NewRequest(&monarchv1.RevokeSessionRequest{SessionId: oth})); err != nil {
		t.Fatal(err)
	}
	_, err = other.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	wantErr(t, err, connect.CodeUnauthenticated, "")

	if _, err := c.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{})); err != nil {
		t.Fatal(err)
	}
	_, err = c.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	wantErr(t, err, connect.CodeUnauthenticated, "")
}

func TestRevokeOtherUsersSession(t *testing.T) {
	a, c := start(t)
	ctx := context.Background()
	register(t, c, "x@example.com", "Xavier")
	list, _ := c.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	victim := list.Msg.Sessions[0].Id

	c2 := browser(a, a.NewClient())
	register(t, c2, "y@example.com", "Yolanda")
	_, err := c2.RevokeSession(ctx, connect.NewRequest(&monarchv1.RevokeSessionRequest{SessionId: victim}))
	wantErr(t, err, connect.CodeNotFound, "Không tìm thấy phiên.")
	_, err = c2.RevokeSession(ctx, connect.NewRequest(&monarchv1.RevokeSessionRequest{SessionId: "not-a-uuid"}))
	wantErr(t, err, connect.CodeNotFound, "Không tìm thấy phiên.")
}

func TestBannedLogin(t *testing.T) {
	a, c := start(t)
	ctx := context.Background()
	register(t, c, "b@example.com", "Banned")
	if _, err := a.Env.Pool.Exec(ctx, `UPDATE users SET banned_until='infinity', ban_reason='spam' WHERE email='b@example.com'`); err != nil {
		t.Fatal(err)
	}
	c2 := browser(a, a.NewClient())
	_, err := c2.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: "b@example.com", Password: "correct horse"}))
	wantErr(t, err, connect.CodePermissionDenied, "spam")
}

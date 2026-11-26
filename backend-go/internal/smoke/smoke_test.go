//go:build smoke

// Package smoke drives a running dev stack (make dev && make seed) end to end.
package smoke

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/coder/websocket"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
)

var (
	base          = flag.String("base", "http://localhost:8080", "API base URL")
	mailpit       = flag.String("mailpit", "http://localhost:8025", "Mailpit base URL")
	adminEmail    = flag.String("admin-email", "", "optional: existing admin account to check ROLE_ADMIN for")
	adminPassword = flag.String("admin-password", "", "password of -admin-email")
)

var tokenRe = regexp.MustCompile(`xac-minh-email\?token=([A-Za-z0-9_\-%.]+)`)

// bearer adds the session token like a native client (no Origin header).
func bearer(token string) connect.Option {
	return connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("Authorization", "Bearer "+token)
			return next(ctx, req)
		}
	}))
}

func getJSON(t *testing.T, u string, out any) {
	t.Helper()
	resp, err := http.Get(u)
	if err != nil {
		t.Fatalf("GET %s: %v", u, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 {
		t.Fatalf("GET %s: %d %s", u, resp.StatusCode, b)
	}
	if err := json.Unmarshal(b, out); err != nil {
		t.Fatalf("GET %s: %v", u, err)
	}
}

// verificationToken polls Mailpit for the verification mail sent to email.
func verificationToken(t *testing.T, email string) string {
	t.Helper()
	q := url.QueryEscape("to:" + email)
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		var list struct {
			Messages []struct{ ID, Subject string }
		}
		getJSON(t, *mailpit+"/api/v1/search?query="+q, &list)
		for _, m := range list.Messages {
			var msg struct{ Text, HTML string }
			getJSON(t, *mailpit+"/api/v1/message/"+m.ID, &msg)
			if sub := tokenRe.FindStringSubmatch(msg.Text + msg.HTML); sub != nil {
				tok, err := url.QueryUnescape(sub[1])
				if err != nil {
					t.Fatal(err)
				}
				return tok
			}
		}
		time.Sleep(300 * time.Millisecond)
	}
	t.Fatalf("no verification mail for %s in Mailpit", email)
	return ""
}

func TestSmokeFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 15 * time.Second}
	authC := monarchv1connect.NewAuthServiceClient(hc, *base)

	id := uuid.NewString()[:8]
	email := fmt.Sprintf("smoke-%s@example.com", id)
	const password = "Smoke-Test-Pass-1"

	if _, err := authC.Register(ctx, connect.NewRequest(&monarchv1.RegisterRequest{
		Email: email, Password: password, DisplayName: "Smoke" + id,
	})); err != nil {
		t.Fatalf("Register: %v", err)
	}
	tok := verificationToken(t, email)
	if _, err := authC.VerifyEmail(ctx, connect.NewRequest(&monarchv1.VerifyEmailRequest{Token: tok})); err != nil {
		t.Fatalf("VerifyEmail: %v", err)
	}
	login, err := authC.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: email, Password: password}))
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	session := login.Msg.SessionToken
	if session == "" {
		t.Fatal("native Login returned no session_token")
	}

	me, err := monarchv1connect.NewAccountServiceClient(hc, *base, bearer(session)).
		GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	if !me.Msg.Me.EmailVerified {
		t.Fatal("email_verified = false after VerifyEmail")
	}

	tk, err := monarchv1connect.NewRealtimeServiceClient(hc, *base, bearer(session)).
		IssueTicket(ctx, connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("IssueTicket: %v", err)
	}
	wsURL := "ws" + strings.TrimPrefix(*base, "http") + "/ws?ticket=" + url.QueryEscape(tk.Msg.Ticket)
	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial: %v", err)
	}
	defer conn.CloseNow()
	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("ws read: %v", err)
	}
	var ev monarchv1.ServerEvent
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(data, &ev); err != nil {
		t.Fatalf("decode %s: %v", data, err)
	}
	if ev.GetHello() == nil || ev.GetHello().ConnectionId == "" {
		t.Fatalf("first frame is not hello: %s", data)
	}
}

// TestAdminRole logs in as an existing admin (created with `api admin create`)
// and checks GetMe reports ROLE_ADMIN. Skipped unless -admin-email is given.
func TestAdminRole(t *testing.T) {
	if *adminEmail == "" {
		t.Skip("-admin-email not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 15 * time.Second}
	login, err := monarchv1connect.NewAuthServiceClient(hc, *base).
		Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: *adminEmail, Password: *adminPassword}))
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	me, err := monarchv1connect.NewAccountServiceClient(hc, *base, bearer(login.Msg.SessionToken)).
		GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	if got := me.Msg.Me.User.Role; got != monarchv1.Role_ROLE_ADMIN {
		t.Fatalf("role = %v, want ROLE_ADMIN", got)
	}
}

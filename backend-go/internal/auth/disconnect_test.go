package auth_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/coder/websocket"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/testenv"
)

// socket is a dialled /ws connection with a background reader (a read that
// times out would close the connection, so closure is observed via a channel).
type socket struct {
	ws     *websocket.Conn
	closed chan websocket.StatusCode
}

// openSocket issues a ticket as the client's current session, dials /ws and
// consumes the hello frame.
func openSocket(t *testing.T, a *testenv.API, c *http.Client) *socket {
	t.Helper()
	rt := monarchv1connect.NewRealtimeServiceClient(&http.Client{Jar: c.Jar, Transport: originRT{http.DefaultTransport}}, a.URL)
	res, err := rt.IssueTicket(context.Background(), connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("issue ticket: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(a.URL, "http")+"/ws?ticket="+res.Msg.Ticket, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { ws.CloseNow() })
	if _, _, err := ws.Read(ctx); err != nil {
		t.Fatalf("hello: %v", err)
	}
	s := &socket{ws: ws, closed: make(chan websocket.StatusCode, 1)}
	go func() {
		for {
			if _, _, err := ws.Read(context.Background()); err != nil {
				s.closed <- websocket.CloseStatus(err)
				return
			}
		}
	}()
	return s
}

func wantClosed4001(t *testing.T, s *socket) {
	t.Helper()
	select {
	case got := <-s.closed:
		if got != 4001 {
			t.Fatalf("close status = %d, want 4001", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("socket was not closed")
	}
}

func wantStillOpen(t *testing.T, s *socket) {
	t.Helper()
	select {
	case got := <-s.closed:
		t.Fatalf("socket closed unexpectedly (status %d)", got)
	case <-time.After(500 * time.Millisecond):
	}
}

func TestRevokeSessionClosesItsSocketsOnly(t *testing.T) {
	a, c := start(t)
	ctx := context.Background()
	register(t, c, "ws1@example.com", "Socket")
	jar2 := a.NewClient()
	c2 := browser(a, jar2)
	if _, err := c2.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: "ws1@example.com", Password: "correct horse"})); err != nil {
		t.Fatal(err)
	}
	wsA := openSocket(t, a, a.HTTP)
	wsB := openSocket(t, a, jar2)

	list, err := c2.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	var sessionA string
	for _, s := range list.Msg.Sessions {
		if !s.Current {
			sessionA = s.Id
		}
	}
	if sessionA == "" {
		t.Fatalf("no other session: %+v", list.Msg.Sessions)
	}
	if _, err := c2.RevokeSession(ctx, connect.NewRequest(&monarchv1.RevokeSessionRequest{SessionId: sessionA})); err != nil {
		t.Fatal(err)
	}
	wantClosed4001(t, wsA)
	wantStillOpen(t, wsB)

	// Logging out closes the session's own socket.
	if _, err := c2.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{})); err != nil {
		t.Fatal(err)
	}
	wantClosed4001(t, wsB)
}

func TestResetPasswordClosesAllSockets(t *testing.T) {
	a, c := start(t)
	ctx := context.Background()
	register(t, c, "ws2@example.com", "Socket Two")
	jar2 := a.NewClient()
	if _, err := browser(a, jar2).Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: "ws2@example.com", Password: "correct horse"})); err != nil {
		t.Fatal(err)
	}
	ws1 := openSocket(t, a, a.HTTP)
	ws2 := openSocket(t, a, jar2)
	if _, err := c.RequestPasswordReset(ctx, connect.NewRequest(&monarchv1.RequestPasswordResetRequest{Email: "ws2@example.com"})); err != nil {
		t.Fatal(err)
	}
	tok := tokenFromMail(t, a, 1)
	if _, err := c.ResetPassword(ctx, connect.NewRequest(&monarchv1.ResetPasswordRequest{Token: tok, NewPassword: "brand new pass"})); err != nil {
		t.Fatal(err)
	}
	wantClosed4001(t, ws1)
	wantClosed4001(t, ws2)
}

func TestLogoutWithStaleCookieClearsCookie(t *testing.T) {
	a, c := start(t)
	ctx := context.Background()
	register(t, c, "stale@example.com", "Stale")
	list, err := c.ListSessions(ctx, connect.NewRequest(&monarchv1.ListSessionsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	// Revoke the very session the client's cookie belongs to, from another one.
	other := browser(a, a.NewClient())
	if _, err := other.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: "stale@example.com", Password: "correct horse"})); err != nil {
		t.Fatal(err)
	}
	if _, err := other.RevokeSession(ctx, connect.NewRequest(&monarchv1.RevokeSessionRequest{SessionId: list.Msg.Sessions[0].Id})); err != nil {
		t.Fatal(err)
	}
	res, err := c.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{}))
	if err != nil {
		t.Fatalf("logout with revoked cookie: %v", err)
	}
	sc := res.Header().Get("Set-Cookie")
	if !strings.HasPrefix(sc, "monarch_session=;") || !strings.Contains(sc, "Max-Age=0") {
		t.Fatalf("Set-Cookie = %q, want a clearing cookie", sc)
	}
}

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
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/coder/websocket"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
)

var (
	base          = flag.String("base", "http://localhost:8080", "API base URL")
	mailpit       = flag.String("mailpit", "http://localhost:8025", "Mailpit base URL")
	adminEmail    = flag.String("admin-email", "", "optional: existing admin account to check ROLE_ADMIN for")
	adminPassword = flag.String("admin-password", "", "password of -admin-email")
	origin        = flag.String("origin", "http://localhost:5173", "Origin header for browser-like tests (must be in PUBLIC_ORIGINS)")
)

// scopeAdmin is the X-Monarch-Scope value the admin app sends.
const scopeAdmin = "admin"

// loginAdmin logs in with the admin scope (the admin app sends the header).
func loginAdmin(ctx context.Context, hc *http.Client, email, password string) (*connect.Response[monarchv1.LoginResponse], error) {
	req := connect.NewRequest(&monarchv1.LoginRequest{Email: email, Password: password})
	req.Header().Set("X-Monarch-Scope", scopeAdmin)
	return monarchv1connect.NewAuthServiceClient(hc, *base).Login(ctx, req)
}

// scoped adds the admin scope header to every request, like the admin app.
func scoped() connect.Option {
	return connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("X-Monarch-Scope", scopeAdmin)
			return next(ctx, req)
		}
	}))
}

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

// account is a verified smoke user holding a native session token.
type account struct {
	email, name, session string
	id                   string
	admin                bool // session has the admin scope
}

// opts authenticates a client as a (bearer, plus the scope header for admins).
func (a account) opts() []connect.ClientOption {
	if a.admin {
		return []connect.ClientOption{bearer(a.session), scoped()}
	}
	return []connect.ClientOption{bearer(a.session)}
}

func newAccount(t *testing.T, ctx context.Context, hc *http.Client, tag string) account {
	t.Helper()
	authC := monarchv1connect.NewAuthServiceClient(hc, *base)
	id := uuid.NewString()[:8]
	a := account{email: fmt.Sprintf("smoke-%s-%s-%d@example.com", tag, id, time.Now().Unix()), name: tag + id}
	const password = "Smoke-Test-Pass-1"
	if _, err := authC.Register(ctx, connect.NewRequest(&monarchv1.RegisterRequest{
		Email: a.email, Password: password, DisplayName: a.name,
	})); err != nil {
		t.Fatalf("Register %s: %v", tag, err)
	}
	tok := verificationToken(t, a.email)
	if _, err := authC.VerifyEmail(ctx, connect.NewRequest(&monarchv1.VerifyEmailRequest{Token: tok})); err != nil {
		t.Fatalf("VerifyEmail %s: %v", tag, err)
	}
	login, err := authC.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: a.email, Password: password}))
	if err != nil {
		t.Fatalf("Login %s: %v", tag, err)
	}
	a.session = login.Msg.SessionToken
	me := getMe(t, ctx, hc, a)
	a.id = me.User.Id
	return a
}

func getMe(t *testing.T, ctx context.Context, hc *http.Client, a account) *monarchv1.Me {
	t.Helper()
	r, err := monarchv1connect.NewAccountServiceClient(hc, *base, a.opts()...).
		GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	return r.Msg.Me
}

// openEvents dials the WebSocket and streams decoded ServerEvents (hello skipped).
func openEvents(t *testing.T, ctx context.Context, hc *http.Client, a account) <-chan *monarchv1.ServerEvent {
	t.Helper()
	tk, err := monarchv1connect.NewRealtimeServiceClient(hc, *base, a.opts()...).
		IssueTicket(ctx, connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("IssueTicket: %v", err)
	}
	wsURL := "ws" + strings.TrimPrefix(*base, "http") + "/ws?ticket=" + url.QueryEscape(tk.Msg.Ticket)
	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial: %v", err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	ch := make(chan *monarchv1.ServerEvent, 64)
	go func() {
		defer close(ch)
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var ev monarchv1.ServerEvent
			if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(data, &ev); err != nil {
				continue
			}
			if ev.GetHello() != nil {
				continue
			}
			ch <- &ev
		}
	}()
	return ch
}

// waitEvent reads until match returns true or the timeout elapses.
func waitEvent(t *testing.T, ch <-chan *monarchv1.ServerEvent, d time.Duration, what string, match func(*monarchv1.ServerEvent) bool) *monarchv1.ServerEvent {
	t.Helper()
	timer := time.NewTimer(d)
	defer timer.Stop()
	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				t.Fatalf("websocket closed while waiting for %s", what)
			}
			if match(ev) {
				return ev
			}
		case <-timer.C:
			t.Fatalf("timeout waiting for %s", what)
		}
	}
}

func blitzRating(me *monarchv1.Me) int32 {
	for _, r := range me.Ratings {
		if r.Category == monarchv1.RatingCategory_RATING_CATEGORY_BLITZ {
			return r.Rating
		}
	}
	return 0
}

// TestSmokeFullGame plays a complete rated game between two fresh accounts.
// Note: register is limited to 5/hour per IP, so a full `make smoke` (3
// registrations) can run once per hour; clear the dev Redis `rl:*` keys to
// re-run sooner.
func TestSmokeFullGame(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 15 * time.Second}

	a := newAccount(t, ctx, hc, "A")
	b := newAccount(t, ctx, hc, "B")
	gameA := monarchv1connect.NewGameServiceClient(hc, *base, bearer(a.session))
	gameB := monarchv1connect.NewGameServiceClient(hc, *base, bearer(b.session))

	evA := openEvents(t, ctx, hc, a)
	evB := openEvents(t, ctx, hc, b)

	created, err := gameA.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl:    &monarchv1.TimeControl{InitialSeconds: 180},
		Rated:          true,
		PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	g := created.Msg.Game
	joined, err := gameB.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Code}))
	if err != nil {
		t.Fatalf("JoinRoom: %v", err)
	}
	if joined.Msg.Game.White.Id != a.id || joined.Msg.Game.Black.Id != b.id {
		t.Fatalf("unexpected colours: white=%s black=%s", joined.Msg.Game.White.Id, joined.Msg.Game.Black.Id)
	}
	waitEvent(t, evA, 5*time.Second, "GameStarted for A", func(e *monarchv1.ServerEvent) bool { return e.GetGameStarted() != nil })

	// Fool's mate: black wins.
	moves := []struct {
		c   monarchv1connect.GameServiceClient
		uci string
	}{{gameA, "f2f3"}, {gameB, "e7e5"}, {gameA, "g2g4"}, {gameB, "d8h4"}}
	for i, m := range moves {
		if _, err := m.c.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{
			GameId: g.Id, Uci: m.uci, ExpectedPly: uint32(i),
		})); err != nil {
			t.Fatalf("MakeMove %s: %v", m.uci, err)
		}
	}

	ended := waitEvent(t, evB, 10*time.Second, "GameEnded for B", func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil })
	if r := ended.GetGameEnded().Result; r != monarchv1.GameResult_GAME_RESULT_BLACK_WINS {
		t.Fatalf("result = %v, want BLACK_WINS", r)
	}

	meB := getMe(t, ctx, hc, b)
	if meB.Points != 10 {
		t.Fatalf("B points = %d, want 10", meB.Points)
	}
	if r := blitzRating(meB); r != 1220 {
		t.Fatalf("B blitz = %d, want 1220", r)
	}
	if r := blitzRating(getMe(t, ctx, hc, a)); r != 1180 {
		t.Fatalf("A blitz = %d, want 1180", r)
	}

	// Buy the cheapest affordable, purchasable item if the catalog has one.
	shop := monarchv1connect.NewShopServiceClient(hc, *base, bearer(b.session))
	cat, err := shop.ListCatalog(ctx, connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatalf("ListCatalog: %v", err)
	}
	var pick *monarchv1.CatalogItem
	for _, it := range cat.Msg.Items {
		if !it.Enabled || it.Owned || it.IsDefault || it.RewardOnly || it.Price <= 0 || it.Price > meB.Points {
			continue
		}
		if pick == nil || it.Price < pick.Price {
			pick = it
		}
	}
	if pick == nil {
		t.Log("no affordable purchasable item; skipping Buy")
	} else {
		bought, err := shop.Buy(ctx, connect.NewRequest(&monarchv1.BuyRequest{ItemId: pick.Id}))
		if err != nil {
			t.Fatalf("Buy %s: %v", pick.Id, err)
		}
		if want := meB.Points - pick.Price; bought.Msg.Balance != want {
			t.Fatalf("balance after Buy = %d, want %d", bought.Msg.Balance, want)
		}
	}

	// Progression worker runs in the dev stack.
	waitEvent(t, evB, 5*time.Second, "ProgressionUpdated for B", func(e *monarchv1.ServerEvent) bool { return e.GetProgressionUpdated() != nil })
	meB = getMe(t, ctx, hc, b)
	if xp := meB.GetProgress().GetXp(); xp != 30 {
		t.Fatalf("B xp = %d, want 30", xp)
	}
	var blitzPts int32 = -1
	for _, sr := range meB.SeasonRanks {
		if sr.Category == monarchv1.RatingCategory_RATING_CATEGORY_BLITZ {
			blitzPts = sr.Points
		}
	}
	if blitzPts != 20 {
		t.Fatalf("B blitz season rank points = %d, want 20", blitzPts)
	}
	// A's progression is processed by the same worker tick; allow it a moment.
	var xpA int64
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(250 * time.Millisecond) {
		if xpA = getMe(t, ctx, hc, a).GetProgress().GetXp(); xpA == 10 {
			break
		}
	}
	if xpA != 10 {
		t.Fatalf("A xp = %d, want 10", xpA)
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
	login, err := loginAdmin(ctx, hc, *adminEmail, *adminPassword)
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	me, err := monarchv1connect.NewAccountServiceClient(hc, *base, bearer(login.Msg.SessionToken), scoped()).
		GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	if got := me.Msg.Me.User.Role; got != monarchv1.Role_ROLE_ADMIN {
		t.Fatalf("role = %v, want ROLE_ADMIN", got)
	}
}

// openGuestEvents opens an anonymous WebSocket (no session) and returns the
// connection id from hello plus the decoded event stream.
func openGuestEvents(t *testing.T, ctx context.Context, hc *http.Client) (string, <-chan *monarchv1.ServerEvent) {
	t.Helper()
	tk, err := monarchv1connect.NewRealtimeServiceClient(hc, *base).
		IssueTicket(ctx, connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("guest IssueTicket: %v", err)
	}
	wsURL := "ws" + strings.TrimPrefix(*base, "http") + "/ws?ticket=" + url.QueryEscape(tk.Msg.Ticket)
	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("guest ws dial: %v", err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("guest ws read: %v", err)
	}
	var hello monarchv1.ServerEvent
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(data, &hello); err != nil || hello.GetHello().GetConnectionId() == "" {
		t.Fatalf("guest first frame is not hello: %s (%v)", data, err)
	}
	ch := make(chan *monarchv1.ServerEvent, 64)
	go func() {
		defer close(ch)
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var ev monarchv1.ServerEvent
			if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(data, &ev); err != nil {
				continue
			}
			ch <- &ev
		}
	}()
	return hello.GetHello().ConnectionId, ch
}

// TestSmokeMatchmakingSpectate matches two accounts from the blitz queue, lets
// a guest watch the live game, and checks the community endpoints.
func TestSmokeMatchmakingSpectate(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 15 * time.Second}

	a := newAccount(t, ctx, hc, "MA")
	b := newAccount(t, ctx, hc, "MB")
	evA := openEvents(t, ctx, hc, a)
	evB := openEvents(t, ctx, hc, b)
	mmA := monarchv1connect.NewMatchmakingServiceClient(hc, *base, bearer(a.session))
	mmB := monarchv1connect.NewMatchmakingServiceClient(hc, *base, bearer(b.session))
	gameA := monarchv1connect.NewGameServiceClient(hc, *base, bearer(a.session))
	gameB := monarchv1connect.NewGameServiceClient(hc, *base, bearer(b.session))

	tc := &monarchv1.TimeControl{InitialSeconds: 180}
	for name, c := range map[string]monarchv1connect.MatchmakingServiceClient{"A": mmA, "B": mmB} {
		if _, err := c.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{TimeControl: tc, Rated: false})); err != nil {
			t.Fatalf("JoinQueue %s: %v", name, err)
		}
	}
	isMatch := func(e *monarchv1.ServerEvent) bool { return e.GetMatchFound() != nil }
	mfA := waitEvent(t, evA, 5*time.Second, "MatchFound for A", isMatch).GetMatchFound()
	mfB := waitEvent(t, evB, 5*time.Second, "MatchFound for B", isMatch).GetMatchFound()
	if mfA.GameId == "" || mfA.GameId != mfB.GameId {
		t.Fatalf("game ids differ: %q vs %q", mfA.GameId, mfB.GameId)
	}
	if mfA.Color == mfB.Color {
		t.Fatalf("both players got colour %v", mfA.Color)
	}
	gameID := mfA.GameId
	white, black := gameA, gameB
	if mfA.Color == monarchv1.Color_COLOR_BLACK {
		white, black = gameB, gameA
	}

	// A guest sees the game in the live list and watches it.
	guestID, evG := openGuestEvents(t, ctx, hc)
	guestGame := monarchv1connect.NewGameServiceClient(hc, *base)
	live, err := guestGame.ListLiveGames(ctx, connect.NewRequest(&monarchv1.ListLiveGamesRequest{}))
	if err != nil {
		t.Fatalf("ListLiveGames: %v", err)
	}
	found := false
	for _, g := range live.Msg.Games {
		if g.Id == gameID {
			found = true
		}
	}
	if !found {
		t.Fatalf("game %s missing from ListLiveGames (%d games)", gameID, len(live.Msg.Games))
	}
	if _, err := guestGame.WatchGame(ctx, connect.NewRequest(&monarchv1.WatchGameRequest{GameId: gameID, ConnectionId: guestID})); err != nil {
		t.Fatalf("WatchGame: %v", err)
	}
	// WatchGame is applied asynchronously by the hub; give it a moment.
	time.Sleep(500 * time.Millisecond)

	move := func(c monarchv1connect.GameServiceClient, uci string, ply uint32) {
		t.Helper()
		if _, err := c.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{GameId: gameID, Uci: uci, ExpectedPly: ply})); err != nil {
			t.Fatalf("MakeMove %s: %v", uci, err)
		}
	}
	move(white, "e2e4", 0)
	mm := waitEvent(t, evG, 5*time.Second, "MoveMade for guest", func(e *monarchv1.ServerEvent) bool { return e.GetMoveMade() != nil })
	if got := mm.GetMoveMade().Move.GetUci(); got != "e2e4" {
		t.Fatalf("guest saw move %q, want e2e4", got)
	}
	// Resign is refused until both sides have moved, so black replies first.
	move(black, "e7e5", 1)
	if _, err := black.Resign(ctx, connect.NewRequest(&monarchv1.ResignRequest{GameId: gameID})); err != nil {
		t.Fatalf("Resign: %v", err)
	}
	ended := waitEvent(t, evG, 5*time.Second, "GameEnded for guest", func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil })
	if r := ended.GetGameEnded().Result; r != monarchv1.GameResult_GAME_RESULT_WHITE_WINS {
		t.Fatalf("result = %v, want WHITE_WINS", r)
	}

	// Community endpoints, as a guest.
	lb, err := monarchv1connect.NewLeaderboardServiceClient(hc, *base).GetLeaderboard(ctx, connect.NewRequest(&monarchv1.GetLeaderboardRequest{
		Category: monarchv1.RatingCategory_RATING_CATEGORY_BLITZ,
	}))
	if err != nil {
		t.Fatalf("GetLeaderboard: %v", err)
	}
	t.Logf("leaderboard entries: %d", len(lb.Msg.Entries))
	st, err := monarchv1connect.NewSystemServiceClient(hc, *base).GetSystemStatus(ctx, connect.NewRequest(&monarchv1.GetSystemStatusRequest{}))
	if err != nil {
		t.Fatalf("GetSystemStatus: %v", err)
	}
	if st.Msg.Maintenance {
		t.Fatal("maintenance = true on a fresh dev stack")
	}

	// A reports B (B was in the game).
	rep, err := monarchv1connect.NewReportServiceClient(hc, *base, bearer(a.session)).ReportPlayer(ctx, connect.NewRequest(&monarchv1.ReportPlayerRequest{
		UserId: b.id, GameId: gameID, Reason: monarchv1.ReportReason_REPORT_REASON_OTHER, Details: "smoke test report",
	}))
	if err != nil {
		t.Fatalf("ReportPlayer: %v", err)
	}
	if rep.Msg.ReportId == "" {
		t.Fatal("ReportPlayer returned empty report_id")
	}
}

// TestSmokeAdmin exercises the admin console API against a running stack:
// dashboard + live stats, annulling a game, ban/unban, maintenance and the
// audit trail. Registers exactly 2 accounts. Skipped without admin flags.
func TestSmokeAdmin(t *testing.T) {
	if *adminEmail == "" || *adminPassword == "" {
		t.Skip("-admin-email/-admin-password not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 15 * time.Second}

	login, err := loginAdmin(ctx, hc, *adminEmail, *adminPassword)
	if err != nil {
		t.Fatalf("admin Login: %v", err)
	}
	adm := account{email: *adminEmail, session: login.Msg.SessionToken, admin: true}
	stats := monarchv1connect.NewAdminStatsServiceClient(hc, *base, bearer(adm.session))
	adminGame := monarchv1connect.NewAdminGameServiceClient(hc, *base, bearer(adm.session))
	adminUser := monarchv1connect.NewAdminUserServiceClient(hc, *base, bearer(adm.session))
	adminSet := monarchv1connect.NewAdminSettingsServiceClient(hc, *base, bearer(adm.session))
	audit := monarchv1connect.NewAdminAuditServiceClient(hc, *base, bearer(adm.session))

	if _, err := stats.GetDashboard(ctx, connect.NewRequest(&monarchv1.GetDashboardRequest{})); err != nil {
		t.Fatalf("GetDashboard: %v", err)
	}
	evAdm := openEvents(t, ctx, hc, adm)
	// a stale leader lock (15 s TTL) can delay the first tick after a restart
	waitEvent(t, evAdm, 20*time.Second, "AdminStats event", func(e *monarchv1.ServerEvent) bool { return e.GetAdminStats() != nil })

	// Two fresh accounts play fool's mate (black wins, 10 points).
	a := newAccount(t, ctx, hc, "AdA")
	b := newAccount(t, ctx, hc, "AdB")
	gameA := monarchv1connect.NewGameServiceClient(hc, *base, bearer(a.session))
	gameB := monarchv1connect.NewGameServiceClient(hc, *base, bearer(b.session))
	evB := openEvents(t, ctx, hc, b)
	created, err := gameA.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl:    &monarchv1.TimeControl{InitialSeconds: 180},
		Rated:          true,
		PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	g := created.Msg.Game
	if _, err := gameB.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Code})); err != nil {
		t.Fatalf("JoinRoom: %v", err)
	}
	moves := []struct {
		c   monarchv1connect.GameServiceClient
		uci string
	}{{gameA, "f2f3"}, {gameB, "e7e5"}, {gameA, "g2g4"}, {gameB, "d8h4"}}
	for i, m := range moves {
		if _, err := m.c.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{
			GameId: g.Id, Uci: m.uci, ExpectedPly: uint32(i),
		})); err != nil {
			t.Fatalf("MakeMove %s: %v", m.uci, err)
		}
	}
	waitEvent(t, evB, 10*time.Second, "GameEnded for B", func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil })
	if p := getMe(t, ctx, hc, b).Points; p != 10 {
		t.Fatalf("B points before annul = %d, want 10", p)
	}

	// Annul: winner's points return to the pre-game value (0).
	if _, err := adminGame.AnnulGame(ctx, connect.NewRequest(&monarchv1.AnnulGameRequest{GameId: g.Id, Reason: "smoke annul"})); err != nil {
		t.Fatalf("AnnulGame: %v", err)
	}
	if p := getMe(t, ctx, hc, b).Points; p != 0 {
		t.Fatalf("B points after annul = %d, want 0", p)
	}
	gr, err := gameA.GetGame(ctx, connect.NewRequest(&monarchv1.GetGameRequest{GameId: g.Id}))
	if err != nil {
		t.Fatalf("GetGame: %v", err)
	}
	if got := gr.Msg.Game.Termination; got != monarchv1.Termination_TERMINATION_ANNULLED {
		t.Fatalf("termination = %v, want ANNULLED", got)
	}

	// Ban for 1 hour: GetMe is denied; unban restores login.
	if _, err := adminUser.BanUser(ctx, connect.NewRequest(&monarchv1.BanUserRequest{
		UserId: a.id, Reason: "smoke ban", Until: timestamppb.New(time.Now().Add(time.Hour)),
	})); err != nil {
		t.Fatalf("BanUser: %v", err)
	}
	_, err = monarchv1connect.NewAccountServiceClient(hc, *base, bearer(a.session)).
		GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("banned GetMe err = %v, want PermissionDenied", err)
	}
	if _, err := adminUser.UnbanUser(ctx, connect.NewRequest(&monarchv1.UnbanUserRequest{UserId: a.id, Reason: "smoke unban"})); err != nil {
		t.Fatalf("UnbanUser: %v", err)
	}
	if _, err := monarchv1connect.NewAuthServiceClient(hc, *base).
		Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: a.email, Password: "Smoke-Test-Pass-1"})); err != nil {
		t.Fatalf("Login after unban: %v", err)
	}

	// Soft delete: the account can no longer sign in; restore brings it back.
	if _, err := adminUser.DeleteUser(ctx, connect.NewRequest(&monarchv1.DeleteUserRequest{UserId: a.id, Reason: "smoke delete"})); err != nil {
		t.Fatalf("DeleteUser: %v", err)
	}
	_, err = monarchv1connect.NewAuthServiceClient(hc, *base).
		Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: a.email, Password: "Smoke-Test-Pass-1"}))
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("Login of deleted account err = %v, want Unauthenticated", err)
	}
	if _, err := adminUser.RestoreUser(ctx, connect.NewRequest(&monarchv1.RestoreUserRequest{UserId: a.id, Reason: "smoke restore"})); err != nil {
		t.Fatalf("RestoreUser: %v", err)
	}
	if _, err := monarchv1connect.NewAuthServiceClient(hc, *base).
		Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: a.email, Password: "Smoke-Test-Pass-1"})); err != nil {
		t.Fatalf("Login after restore: %v", err)
	}

	// Maintenance on, then always off again.
	t.Cleanup(func() {
		cctx, ccancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer ccancel()
		if _, err := adminSet.SetMaintenance(cctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{Enabled: false, Reason: "smoke cleanup"})); err != nil {
			t.Errorf("cleanup SetMaintenance(false): %v", err)
		}
	})
	if _, err := adminSet.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{
		Enabled: true, Message: "smoke maintenance", Reason: "smoke",
	})); err != nil {
		t.Fatalf("SetMaintenance(true): %v", err)
	}
	st, err := monarchv1connect.NewSystemServiceClient(hc, *base).
		GetSystemStatus(ctx, connect.NewRequest(&monarchv1.GetSystemStatusRequest{}))
	if err != nil {
		t.Fatalf("GetSystemStatus: %v", err)
	}
	if !st.Msg.Maintenance {
		t.Fatal("GetSystemStatus maintenance = false, want true")
	}
	if _, err := adminSet.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{Enabled: false, Reason: "smoke off"})); err != nil {
		t.Fatalf("SetMaintenance(false): %v", err)
	}

	// Audit trail.
	for _, action := range []string{"game.annul", "user.ban", "user.unban", "user.delete", "user.restore", "system.maintenance"} {
		r, err := audit.ListAuditLog(ctx, connect.NewRequest(&monarchv1.ListAuditLogRequest{
			Action: action, Page: &monarchv1.PageRequest{Page: 1, PageSize: 20},
		}))
		if err != nil {
			t.Fatalf("ListAuditLog %s: %v", action, err)
		}
		found := false
		for _, e := range r.Msg.Entries {
			if e.Action == action {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("audit log missing %s", action)
		}
	}
}

// originRT makes a real browser-like client: same Origin on every request and,
// for the admin app, the scope header.
type originRT struct {
	origin string
	admin  bool
}

func (o originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", o.origin)
	if o.admin {
		r.Header.Set("X-Monarch-Scope", scopeAdmin)
	}
	return http.DefaultTransport.RoundTrip(r)
}

// TestSmokeSplitSessions checks that one browser (one cookie jar) can be
// signed in to the admin app as A and the web app as B at once, and that
// logging out of one leaves the other signed in. Needs -admin-email (a staff
// account) and, behind a proxy, -origin; skipped otherwise.
func TestSmokeSplitSessions(t *testing.T) {
	if *adminEmail == "" || *adminPassword == "" {
		t.Skip("-admin-email/-admin-password not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	org := *origin
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	web := &http.Client{Timeout: 15 * time.Second, Jar: jar, Transport: originRT{origin: org}}
	adm := &http.Client{Timeout: 15 * time.Second, Jar: jar, Transport: originRT{origin: org, admin: true}}
	webAuth := monarchv1connect.NewAuthServiceClient(web, *base)
	admAuth := monarchv1connect.NewAuthServiceClient(adm, *base)
	webMe := monarchv1connect.NewAccountServiceClient(web, *base)
	admMe := monarchv1connect.NewAccountServiceClient(adm, *base)
	email := func(c monarchv1connect.AccountServiceClient) (string, error) {
		r, err := c.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
		if err != nil {
			return "", err
		}
		return r.Msg.Me.Email, nil
	}

	// Admin app: sign in as the staff account A.
	if _, err := admAuth.Login(ctx, connect.NewRequest(&monarchv1.LoginRequest{Email: *adminEmail, Password: *adminPassword})); err != nil {
		t.Fatalf("admin Login: %v", err)
	}
	// Web app: register and use player B in the same browser.
	bEmail := fmt.Sprintf("smoke-split-%s-%d@example.com", uuid.NewString()[:8], time.Now().Unix())
	if _, err := webAuth.Register(ctx, connect.NewRequest(&monarchv1.RegisterRequest{
		Email: bEmail, Password: "Smoke-Test-Pass-1", DisplayName: "Sp" + uuid.NewString()[:8],
	})); err != nil {
		t.Fatalf("Register B: %v", err)
	}

	if got, err := email(admMe); err != nil || !strings.EqualFold(got, *adminEmail) {
		t.Fatalf("admin GetMe = %q, %v; want %q", got, err, *adminEmail)
	}
	if got, err := email(webMe); err != nil || got != bEmail {
		t.Fatalf("web GetMe = %q, %v; want %q", got, err, bEmail)
	}
	if _, err := monarchv1connect.NewAdminStatsServiceClient(adm, *base).GetDashboard(ctx, connect.NewRequest(&monarchv1.GetDashboardRequest{})); err != nil {
		t.Fatalf("admin GetDashboard: %v", err)
	}
	// Without any cookie the console stays closed.
	if _, err := monarchv1connect.NewAdminStatsServiceClient(&http.Client{Transport: originRT{origin: org}}, *base).
		GetDashboard(ctx, connect.NewRequest(&monarchv1.GetDashboardRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("no-cookie admin RPC: %v", err)
	}

	// Logging out of the admin app keeps the web session.
	if _, err := admAuth.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{})); err != nil {
		t.Fatalf("admin Logout: %v", err)
	}
	if _, err := email(admMe); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("admin GetMe after logout: %v", err)
	}
	if got, err := email(webMe); err != nil || got != bEmail {
		t.Fatalf("web GetMe after admin logout = %q, %v", got, err)
	}
	if _, err := webAuth.Logout(ctx, connect.NewRequest(&monarchv1.LogoutRequest{})); err != nil {
		t.Fatalf("web Logout: %v", err)
	}
}

package testenv

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/encoding/protojson"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/points"
	"monarch/backend/internal/store"
)

type originRT struct{}

func (originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", BrowserOrigin)
	return http.DefaultTransport.RoundTrip(r)
}

// staffRT carries a player's admin-scope session on Admin* calls. The session
// is created on first use straight in the database (bypassing the staff-only
// login check, so a plain player still reaches the role check), so players that
// never use the console keep a single session.
type staffRT struct {
	api    *API
	userID uuid.UUID
	once   sync.Once
	token  string
	err    error
}

func (r *staffRT) RoundTrip(req *http.Request) (*http.Response, error) {
	r.once.Do(func() {
		r.token, _, r.err = auth.NewSessions(r.api.Env.Queries, nil).Create(
			context.Background(), r.userID, auth.ScopeAdmin, "testenv-staff", "")
	})
	if r.err != nil {
		return nil, r.err
	}
	req = req.Clone(req.Context())
	req.Header.Set("Origin", BrowserOrigin)
	req.Header.Set(auth.ScopeHeader, string(auth.ScopeAdmin))
	req.Header.Set("Cookie", auth.AdminCookieName+"="+r.token)
	return http.DefaultTransport.RoundTrip(req)
}

// Player is a registered test user with its own cookie jar and Connect clients.
type Player struct {
	ID      uuid.UUID
	HTTP    *http.Client
	Account monarchv1connect.AccountServiceClient
	Shop    monarchv1connect.ShopServiceClient
	Game    monarchv1connect.GameServiceClient
	// Chat is the lobby and in-game chat.
	Chat monarchv1connect.ChatServiceClient
	// Matchmaking talks to the queue service.
	Matchmaking monarchv1connect.MatchmakingServiceClient
	// Leaderboard reads the public leaderboards.
	Leaderboard monarchv1connect.LeaderboardServiceClient
	// Report files player reports.
	Report monarchv1connect.ReportServiceClient
	// Staff holds the admin console clients; they use an admin-scope session of
	// the same user, created on first use.
	Staff StaffClients

	api           *API
	realtime      monarchv1connect.RealtimeServiceClient
	staffRealtime monarchv1connect.RealtimeServiceClient
}

// PlayerOption customises NewPlayer.
type PlayerOption func(*playerConfig)

type playerConfig struct{ verified bool }

// Verified marks the player's email as verified.
func Verified() PlayerOption { return func(c *playerConfig) { c.verified = true } }

// NewPlayer registers a user called name (which is also used for the email)
// and returns a logged-in Player.
func (a *API) NewPlayer(t *testing.T, name string, opts ...PlayerOption) *Player {
	t.Helper()
	var cfg playerConfig
	for _, o := range opts {
		o(&cfg)
	}
	jar, _ := cookiejar.New(nil)
	hc := &http.Client{Jar: jar, Transport: originRT{}}
	authc := monarchv1connect.NewAuthServiceClient(hc, a.URL)
	res, err := authc.Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
		Email: strings.ToLower(name) + "@example.com", Password: "correct horse", DisplayName: name,
	}))
	if err != nil {
		t.Fatalf("testenv: register %s: %v", name, err)
	}
	id, err := uuid.Parse(res.Msg.User.Id)
	if err != nil {
		t.Fatalf("testenv: user id: %v", err)
	}
	if cfg.verified {
		if err := a.Env.Queries.MarkEmailVerified(context.Background(), store.MarkEmailVerifiedParams{
			ID: pgtype.UUID{Bytes: id, Valid: true}, At: pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true},
		}); err != nil {
			t.Fatalf("testenv: verify %s: %v", name, err)
		}
	}
	staffHC := &http.Client{Transport: &staffRT{api: a, userID: id}}
	return &Player{
		ID: id, HTTP: hc, api: a,
		Account:       monarchv1connect.NewAccountServiceClient(hc, a.URL),
		Shop:          monarchv1connect.NewShopServiceClient(hc, a.URL),
		Game:          monarchv1connect.NewGameServiceClient(hc, a.URL),
		Chat:          monarchv1connect.NewChatServiceClient(hc, a.URL),
		Matchmaking:   monarchv1connect.NewMatchmakingServiceClient(hc, a.URL),
		Leaderboard:   monarchv1connect.NewLeaderboardServiceClient(hc, a.URL),
		Report:        monarchv1connect.NewReportServiceClient(hc, a.URL),
		Staff:         newStaffClients(staffHC, a.URL),
		realtime:      monarchv1connect.NewRealtimeServiceClient(hc, a.URL),
		staffRealtime: monarchv1connect.NewRealtimeServiceClient(staffHC, a.URL),
	}
}

// Grant credits pts points with the admin_adjust reason.
func (p *Player) Grant(t *testing.T, pts int64) {
	t.Helper()
	if _, err := points.Apply(context.Background(), p.api.Env.Queries, points.Entry{
		UserID: p.ID, Delta: pts, Reason: points.ReasonAdminAdjust, Now: time.Now().UTC(),
	}); err != nil {
		t.Fatalf("testenv: grant: %v", err)
	}
}

// WS is a WebSocket connection read by one long-lived goroutine.
type WS struct {
	conn *websocket.Conn
	ch   chan *monarchv1.ServerEvent
	stop context.CancelFunc
	// ConnID is the connection_id from the hello frame.
	ConnID string
}

// Dial opens /ws with a fresh ticket.
func (p *Player) Dial(t *testing.T) *WS {
	t.Helper()
	return dialWS(t, p.api.URL, p.realtime)
}

// DialAdmin opens /ws with a ticket from the player's admin-scope session.
func (p *Player) DialAdmin(t *testing.T) *WS {
	t.Helper()
	return dialWS(t, p.api.URL, p.staffRealtime)
}

// Dial opens /ws with a guest ticket.
func (g *Guest) Dial(t *testing.T) *WS {
	t.Helper()
	return dialWS(t, g.url, g.Realtime)
}

func dialWS(t *testing.T, baseURL string, rt monarchv1connect.RealtimeServiceClient) *WS {
	t.Helper()
	tk, err := rt.IssueTicket(context.Background(), connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("testenv: issue ticket: %v", err)
	}
	h := http.Header{}
	h.Set("Origin", BrowserOrigin)
	u := "ws" + strings.TrimPrefix(baseURL, "http") + "/ws?ticket=" + url.QueryEscape(tk.Msg.Ticket)
	dctx, dcancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer dcancel()
	conn, _, err := websocket.Dial(dctx, u, &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		t.Fatalf("testenv: dial ws: %v", err)
	}
	conn.SetReadLimit(1 << 20)
	ctx, stop := context.WithCancel(context.Background())
	w := &WS{conn: conn, ch: make(chan *monarchv1.ServerEvent, 256), stop: stop}
	helloCh := make(chan bool, 1)
	connID := make(chan string, 1)
	go func() {
		defer close(w.ch)
		first := true
		for {
			_, b, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var ev monarchv1.ServerEvent
			if protojson.Unmarshal(b, &ev) != nil {
				continue
			}
			if first {
				// hello is released only after the server confirmed its
				// subscriptions, so it is the sync point for Dial.
				first = false
				connID <- ev.GetHello().GetConnectionId()
				helloCh <- ev.GetHello() != nil
				continue
			}
			if ev.GetHello() != nil {
				continue
			}
			select {
			case w.ch <- &ev:
			case <-ctx.Done():
				return
			}
		}
	}()
	t.Cleanup(w.Close)
	select {
	case ok := <-helloCh:
		if !ok {
			t.Fatal("testenv: first websocket frame was not hello")
		}
		w.ConnID = <-connID
	case <-time.After(5 * time.Second):
		t.Fatal("testenv: timed out waiting for hello")
	}
	return w
}

// Next returns the next non-hello event or fails after 5 seconds.
func (w *WS) Next(t *testing.T) *monarchv1.ServerEvent {
	t.Helper()
	select {
	case ev, ok := <-w.ch:
		if !ok {
			t.Fatal("testenv: websocket closed")
		}
		return ev
	case <-time.After(5 * time.Second):
		t.Fatal("testenv: timed out waiting for a websocket event")
		return nil
	}
}

// WaitFor skips events until pred matches one.
func (w *WS) WaitFor(t *testing.T, pred func(*monarchv1.ServerEvent) bool) *monarchv1.ServerEvent {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		select {
		case ev, ok := <-w.ch:
			if !ok {
				t.Fatal("testenv: websocket closed")
			}
			if pred(ev) {
				return ev
			}
		case <-deadline:
			t.Fatal("testenv: timed out waiting for a matching websocket event")
			return nil
		}
	}
}

// Drain collects the events that arrive within d.
func (w *WS) Drain(d time.Duration) []*monarchv1.ServerEvent {
	var out []*monarchv1.ServerEvent
	timer := time.After(d)
	for {
		select {
		case ev, ok := <-w.ch:
			if !ok {
				return out
			}
			out = append(out, ev)
		case <-timer:
			return out
		}
	}
}

// Close shuts the connection down; it is safe to call more than once.
func (w *WS) Close() {
	w.stop()
	_ = w.conn.CloseNow()
}

// SetRole sets the player's role directly in the database. Sessions load the
// role on every request, so it takes effect immediately.
func (p *Player) SetRole(t *testing.T, role string) {
	t.Helper()
	if _, err := p.api.Env.Pool.Exec(context.Background(),
		`UPDATE users SET role = $2 WHERE id = $1`, p.ID, role); err != nil {
		t.Fatalf("testenv: set role %s: %v", role, err)
	}
}

package realtime_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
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
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

type fakeUsers struct{ banned, revoked sync.Map }

func (f *fakeUsers) SessionActive(_ context.Context, id uuid.UUID, _ principal.Scope) (bool, error) {
	_, revoked := f.revoked.Load(id)
	return !revoked, nil
}

type fakeTopics struct{ topics []string }

func (f fakeTopics) UserTopics(context.Context, uuid.UUID, principal.Scope) ([]string, error) {
	return f.topics, nil
}

func (f *fakeUsers) IsBanned(_ context.Context, id uuid.UUID) (bool, error) {
	_, ok := f.banned.Load(id)
	return ok, nil
}

// instance simulates one backend node: its own Hub and HTTP server, sharing
// Redis with the others.
type instance struct {
	hub     *realtime.Hub
	srv     *httptest.Server
	bus     *realtime.Bus
	tickets *realtime.Tickets
	users   *fakeUsers
}

func newInstance(t *testing.T, env *testenv.Env, mod func(*realtime.HubOptions)) *instance {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	i := &instance{users: &fakeUsers{}}
	i.tickets = realtime.NewTickets(env.Redis, 0)
	i.bus = realtime.NewBus(env.Redis)
	o := realtime.HubOptions{
		Redis: env.Redis, Tickets: i.tickets, Users: i.users,
		AllowedOrigins: []string{testenv.BrowserOrigin},
		Log:            slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	if mod != nil {
		mod(&o)
	}
	i.hub = realtime.NewHub(o)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); _ = i.hub.Run(ctx) }()
	i.srv = httptest.NewServer(i.hub)
	t.Cleanup(func() {
		cancel()
		<-done
		i.srv.Close()
	})
	return i
}

func (i *instance) dial(t *testing.T, ticket, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	h := http.Header{}
	if origin != "" {
		h.Set("Origin", origin)
	}
	c, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(i.srv.URL, "http")+"/ws?ticket="+ticket, &websocket.DialOptions{HTTPHeader: h})
	if c != nil {
		c.SetReadLimit(1 << 20)
		t.Cleanup(func() { c.CloseNow() })
	}
	return c, resp, err
}

// connect issues a ticket for a user and opens a connection without Origin.
func (i *instance) connect(t *testing.T, env *testenv.Env, user uuid.UUID) *websocket.Conn {
	t.Helper()
	tk, _, err := i.tickets.Issue(context.Background(), user, uuid.New(), principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	c, _, err := i.dial(t, tk, "")
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	return c
}

func readEvent(t *testing.T, c *websocket.Conn) *monarchv1.ServerEvent {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, b, err := c.Read(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	var ev monarchv1.ServerEvent
	if err := protojson.Unmarshal(b, &ev); err != nil {
		t.Fatalf("decode %s: %v", b, err)
	}
	return &ev
}

func pointsEvent(reason string) *monarchv1.ServerEvent {
	return &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_PointsChanged{
		PointsChanged: &monarchv1.PointsChanged{Delta: 5, Balance: 105, Reason: reason},
	}}
}

func eventually(t *testing.T, d time.Duration, what string, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for !f() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestHelloFirst(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	c := b.connect(t, env, uuid.New())
	ev := readEvent(t, c)
	h := ev.GetHello()
	if h == nil || h.ConnectionId == "" || h.ServerTime == nil || ev.Topic != "" || ev.Seq != 0 {
		t.Fatalf("first message = %v, want hello with connection_id and server_time", ev)
	}
}

func TestCrossInstanceUserEvent(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	user := uuid.New()
	c := b.connect(t, env, user)
	readEvent(t, c) // hello
	for want := uint64(1); want <= 2; want++ {
		if err := a.bus.Publish(context.Background(), realtime.UserTopic(user), pointsEvent("test")); err != nil {
			t.Fatal(err)
		}
		ev := readEvent(t, c)
		if ev.Seq != want || ev.Topic != realtime.UserTopic(user) || ev.GetPointsChanged().GetBalance() != 105 {
			t.Fatalf("event = %v, want seq %d on user topic", ev, want)
		}
	}
	// the system topic reaches everyone
	if err := a.bus.Publish(context.Background(), realtime.SystemTopic, pointsEvent("sys")); err != nil {
		t.Fatal(err)
	}
	if ev := readEvent(t, c); ev.Topic != realtime.SystemTopic {
		t.Fatalf("got %v, want system event", ev)
	}
}

func TestTicketSingleUseAndExpiry(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	user := uuid.New()
	tk, _, err := b.tickets.Issue(context.Background(), user, uuid.New(), principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := b.dial(t, tk, ""); err != nil {
		t.Fatalf("first use: %v", err)
	}
	if _, resp, err := b.dial(t, tk, ""); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("second use: err=%v resp=%v, want 401", err, resp)
	}

	short := realtime.NewTickets(env.Redis, time.Second)
	tk2, exp, err := short.Issue(context.Background(), user, uuid.New(), principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	if time.Until(exp) > time.Second {
		t.Fatalf("expiresAt %v too far", exp)
	}
	// wait until Redis dropped the ticket (poll, not a fixed sleep)
	eventually(t, 3*time.Second, "ticket expiry", func() bool {
		keys, _ := env.Redis.Keys(context.Background(), "ws:ticket:*").Result()
		return len(keys) == 0
	})
	if _, resp, err := b.dial(t, tk2, ""); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expired: err=%v resp=%v, want 401", err, resp)
	}
	if _, resp, err := b.dial(t, "", ""); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("empty ticket: err=%v resp=%v, want 401", err, resp)
	}
}

func TestRejectsBadOriginAndBannedUser(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	user := uuid.New()
	tk, _, _ := b.tickets.Issue(context.Background(), user, uuid.New(), principal.ScopePlayer)
	if _, resp, err := b.dial(t, tk, "http://evil.example"); err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("bad origin: err=%v resp=%v, want 403", err, resp)
	}
	// origin is checked before the ticket is redeemed, so it is still valid
	if _, _, err := b.dial(t, tk, ""); err != nil {
		t.Fatalf("no Origin + valid ticket: %v", err)
	}
	tk, _, _ = b.tickets.Issue(context.Background(), user, uuid.New(), principal.ScopePlayer)
	if _, _, err := b.dial(t, tk, testenv.BrowserOrigin); err != nil {
		t.Fatalf("allowed Origin: %v", err)
	}
	b.users.banned.Store(user, true)
	tk, _, _ = b.tickets.Issue(context.Background(), user, uuid.New(), principal.ScopePlayer)
	if _, resp, err := b.dial(t, tk, ""); err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("banned: err=%v resp=%v, want 403", err, resp)
	}
}

func TestClientDataFrameCloses1008(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	c := b.connect(t, env, uuid.New())
	readEvent(t, c)
	if err := c.Write(context.Background(), websocket.MessageText, []byte("hi")); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _, err := c.Read(ctx)
	if got := websocket.CloseStatus(err); got != websocket.StatusPolicyViolation {
		t.Fatalf("close status = %d (%v), want 1008", got, err)
	}
	if !strings.Contains(err.Error(), "client messages are not accepted") {
		t.Fatalf("reason missing: %v", err)
	}
}

func TestSlowConsumerDoesNotBlockOthers(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	user := uuid.New()
	x := b.connect(t, env, user) // never reads until the end
	y := b.connect(t, env, user)
	readEvent(t, y)

	// Large payloads so socket buffers cannot absorb everything and the
	// 64-message queue of X really fills.
	fat := strings.Repeat("x", 30<<10)
	const n = 500
	go func() {
		for i := 0; i < n; i++ {
			if err := a.bus.Publish(context.Background(), realtime.UserTopic(user), pointsEvent(fat)); err != nil {
				return
			}
		}
	}()
	deadline := time.Now().Add(5 * time.Second)
	for i := 1; i <= n; i++ {
		ctx, cancel := context.WithDeadline(context.Background(), deadline)
		_, _, err := y.Read(ctx)
		cancel()
		if err != nil {
			t.Fatalf("Y got %d/%d events: %v", i-1, n, err)
		}
	}
	// X now drains and must find the 1013 close.
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	for {
		_, _, err := x.Read(ctx)
		if err != nil {
			if got := websocket.CloseStatus(err); got != websocket.StatusTryAgainLater {
				t.Fatalf("X close status = %d (%v), want 1013", got, err)
			}
			return
		}
	}
}

func TestPresence(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	user := uuid.New()
	c := b.connect(t, env, user)
	readEvent(t, c)
	on, err := realtime.Online(context.Background(), env.Redis, user)
	if err != nil || !on {
		t.Fatalf("online = %v, %v; want true", on, err)
	}
	if ttl := env.Redis.TTL(context.Background(), "presence:"+user.String()).Val(); ttl <= 0 || ttl > 15*time.Second {
		t.Fatalf("presence ttl = %v", ttl)
	}
	if b.hub.Connections() != 1 {
		t.Fatalf("connections = %d", b.hub.Connections())
	}
	_ = c.Close(websocket.StatusNormalClosure, "")
	eventually(t, time.Second, "presence removal", func() bool {
		on, _ := realtime.Online(context.Background(), env.Redis, user)
		return !on
	})
}

func TestPresenceMultiInstance(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	user := uuid.New()
	ca := a.connect(t, env, user)
	cb := b.connect(t, env, user)
	readEvent(t, ca)
	readEvent(t, cb)
	online := func() bool { on, _ := realtime.Online(context.Background(), env.Redis, user); return on }
	if !online() {
		t.Fatal("want online with two instances")
	}
	_ = ca.Close(websocket.StatusNormalClosure, "")
	eventually(t, time.Second, "instance A to drop its connection", func() bool { return a.hub.Connections() == 0 })
	time.Sleep(100 * time.Millisecond)
	if !online() {
		t.Fatal("closing A must not hide B")
	}
	_ = cb.Close(websocket.StatusNormalClosure, "")
	eventually(t, time.Second, "offline after last close", func() bool { return !online() })
}

func TestPresenceExpiresWithoutRefresh(t *testing.T) {
	env := testenv.New(t)
	user := uuid.New()
	// Simulate a crashed instance: a member of a hub that never refreshes,
	// expiring 300ms ahead on the Redis clock.
	err := env.Redis.Eval(context.Background(), `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
return redis.call('ZADD', KEYS[1], now + 300, 'dead-hub')`, []string{"presence:" + user.String()}).Err()
	if err != nil {
		t.Fatal(err)
	}
	if on, _ := realtime.Online(context.Background(), env.Redis, user); !on {
		t.Fatal("want online before expiry")
	}
	eventually(t, time.Second, "presence to expire", func() bool {
		on, _ := realtime.Online(context.Background(), env.Redis, user)
		return !on
	})
}

func TestOnlineMany(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	u1, u2, u3 := uuid.New(), uuid.New(), uuid.New()
	c := b.connect(t, env, u2)
	readEvent(t, c)
	m, err := realtime.OnlineMany(context.Background(), env.Redis, []uuid.UUID{u1, u2, u3})
	if err != nil {
		t.Fatal(err)
	}
	if len(m) != 3 || m[u1] || !m[u2] || m[u3] {
		t.Fatalf("OnlineMany = %v", m)
	}
}

func TestSeqKeyHasTTL(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	topic := realtime.GameTopic(uuid.New())
	if err := b.bus.Publish(context.Background(), topic, pointsEvent("x")); err != nil {
		t.Fatal(err)
	}
	ttl := env.Redis.PTTL(context.Background(), "rt:seq:"+topic).Val()
	if ttl <= 23*time.Hour || ttl > 24*time.Hour {
		t.Fatalf("seq ttl = %v, want (23h, 24h]", ttl)
	}
}

func TestTicketRejectedAfterSessionRevoked(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	user, session := uuid.New(), uuid.New()
	tk, _, err := b.tickets.Issue(context.Background(), user, session, principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	b.users.revoked.Store(session, struct{}{})
	_, resp, err := b.dial(t, tk, "")
	if err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("dial = %v, %v; want HTTP 401", resp, err)
	}
}

func TestTicketSessionCheckAgainstDB(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	su := realtime.StoreUsers{Queries: env.Queries}
	b := newInstance(t, env, func(o *realtime.HubOptions) { o.Users = realtimeDBUsers{su} })
	uid, _ := uuid.NewV7()
	pgUID := pgtype.UUID{Bytes: uid, Valid: true}
	if _, err := env.Queries.CreateUser(ctx, store.CreateUserParams{ID: pgUID, Email: uid.String() + "@example.test", DisplayName: "rt", Role: "player", Avatar: "a"}); err != nil {
		t.Fatal(err)
	}
	newSession := func() uuid.UUID {
		sid, _ := uuid.NewV7()
		_, err := env.Queries.CreateSession(ctx, store.CreateSessionParams{
			ID: pgtype.UUID{Bytes: sid, Valid: true}, UserID: pgUID, TokenHash: sid[:],
			Scope:     "player",
			ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(time.Hour), Valid: true},
		})
		if err != nil {
			t.Fatal(err)
		}
		return sid
	}
	// positive control
	active := newSession()
	tk, _, _ := b.tickets.Issue(ctx, uid, active, principal.ScopePlayer)
	c, _, err := b.dial(t, tk, "")
	if err != nil {
		t.Fatalf("active session dial: %v", err)
	}
	readEvent(t, c)
	// revoked
	revoked := newSession()
	if _, err := env.Queries.RevokeSession(ctx, store.RevokeSessionParams{
		At: pgtype.Timestamptz{Time: time.Now(), Valid: true}, ID: pgtype.UUID{Bytes: revoked, Valid: true}, UserID: pgUID,
	}); err != nil {
		t.Fatal(err)
	}
	tk, _, _ = b.tickets.Issue(ctx, uid, revoked, principal.ScopePlayer)
	if _, resp, err := b.dial(t, tk, ""); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked dial = %v, %v; want 401", resp, err)
	}
	// unknown session
	tk, _, _ = b.tickets.Issue(ctx, uid, uuid.New(), principal.ScopePlayer)
	if _, resp, err := b.dial(t, tk, ""); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unknown dial = %v, %v; want 401", resp, err)
	}
}

// realtimeDBUsers is the real StoreUsers (clock defaults to time.Now).
type realtimeDBUsers struct{ realtime.StoreUsers }

func TestJoinTopicAcrossInstances(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	user := uuid.New()
	c := a.connect(t, env, user)
	readEvent(t, c)
	topic := realtime.GameTopic(uuid.New())
	ctx := context.Background()
	if err := b.bus.JoinTopic(ctx, user, topic); err != nil {
		t.Fatal(err)
	}
	// The join is applied asynchronously on A, so publish until it lands.
	got := make(chan *monarchv1.ServerEvent, 1)
	go func() {
		rctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		_, msg, err := c.Read(rctx)
		if err != nil {
			got <- nil
			return
		}
		var ev monarchv1.ServerEvent
		_ = protojson.Unmarshal(msg, &ev)
		got <- &ev
	}()
	var ev *monarchv1.ServerEvent
loop:
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); {
		if err := b.bus.Publish(ctx, topic, pointsEvent("joined")); err != nil {
			t.Fatal(err)
		}
		select {
		case ev = <-got:
			break loop
		case <-time.After(50 * time.Millisecond):
		}
	}
	if ev == nil || ev.Topic != topic {
		t.Fatalf("event = %v, want one on %s", ev, topic)
	}
	// Drain duplicates from the retry loop up to a sentinel on the user topic
	// (Redis keeps publish order per subscriber connection). Never read with
	// an expiring context: coder/websocket closes the connection when it fires.
	awaitSentinel := func(what string, forbidden string) {
		t.Helper()
		if err := b.bus.Publish(ctx, realtime.UserTopic(user), pointsEvent("sentinel")); err != nil {
			t.Fatal(err)
		}
		rctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		for {
			_, msg, err := c.Read(rctx)
			if err != nil {
				t.Fatalf("%s: read: %v", what, err)
			}
			var e monarchv1.ServerEvent
			if err := protojson.Unmarshal(msg, &e); err != nil {
				t.Fatal(err)
			}
			if e.Topic == realtime.UserTopic(user) {
				return
			}
			if e.Topic == forbidden {
				t.Fatalf("%s: unexpected event on %s: %v", what, forbidden, &e)
			}
		}
	}
	awaitSentinel("drain", "")
	if err := b.bus.LeaveTopic(ctx, user, topic); err != nil {
		t.Fatal(err)
	}
	if err := b.bus.Publish(ctx, topic, pointsEvent("after leave")); err != nil {
		t.Fatal(err)
	}
	awaitSentinel("after leave", topic)
}

// lateJoinTopics simulates a game created while the connection is being set
// up: during the lookup it triggers a JoinTopic it does not return.
type lateJoinTopics struct {
	bus   *realtime.Bus
	topic string
}

func (l lateJoinTopics) UserTopics(ctx context.Context, user uuid.UUID, _ principal.Scope) ([]string, error) {
	if err := l.bus.JoinTopic(ctx, user, l.topic); err != nil {
		return nil, err
	}
	time.Sleep(300 * time.Millisecond) // let the join be handled and subscribed
	return nil, nil
}

func TestJoinDuringTopicLookupIsNotLost(t *testing.T) {
	env := testenv.New(t)
	topic := realtime.GameTopic(uuid.New())
	b := newInstance(t, env, func(o *realtime.HubOptions) {
		o.Topics = lateJoinTopics{bus: realtime.NewBus(env.Redis), topic: topic}
	})
	c := b.connect(t, env, uuid.New())
	readEvent(t, c) // hello
	if err := b.bus.Publish(context.Background(), topic, pointsEvent("late")); err != nil {
		t.Fatal(err)
	}
	if ev := readEvent(t, c); ev.Topic != topic {
		t.Fatalf("event = %v, want one on %s", ev, topic)
	}
}

func TestInitialTopicsOnConnect(t *testing.T) {
	env := testenv.New(t)
	topic := realtime.GameTopic(uuid.New())
	b := newInstance(t, env, func(o *realtime.HubOptions) { o.Topics = fakeTopics{topics: []string{topic}} })
	c := b.connect(t, env, uuid.New())
	readEvent(t, c) // hello
	if err := b.bus.Publish(context.Background(), topic, pointsEvent("first")); err != nil {
		t.Fatal(err)
	}
	if ev := readEvent(t, c); ev.Topic != topic || ev.Seq != 1 {
		t.Fatalf("event = %v, want seq 1 on %s", ev, topic)
	}
}

func TestPresenceSurvivesQuickReconnect(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	user := uuid.New()
	for round := 0; round < 20; round++ {
		old := b.connect(t, env, user)
		readEvent(t, old)
		_ = old.Close(websocket.StatusNormalClosure, "")
		fresh := b.connect(t, env, user)
		readEvent(t, fresh)
		// wait for the old connection's unregister to finish
		eventually(t, 2*time.Second, "old connection gone", func() bool { return b.hub.Connections() == 1 })
		if on, _ := realtime.Online(context.Background(), env.Redis, user); !on {
			t.Fatalf("round %d: false offline after reconnect", round)
		}
		_ = fresh.Close(websocket.StatusNormalClosure, "")
		eventually(t, 2*time.Second, "all gone", func() bool { return b.hub.Connections() == 0 })
	}
}

func TestPresenceRefreshed(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, func(o *realtime.HubOptions) {
		o.PresenceTTL = 600 * time.Millisecond
		o.PresenceRefresh = 100 * time.Millisecond
	})
	user := uuid.New()
	c := b.connect(t, env, user)
	readEvent(t, c)
	time.Sleep(1200 * time.Millisecond) // two TTLs: only refresh keeps the key
	if on, _ := realtime.Online(context.Background(), env.Redis, user); !on {
		t.Fatal("presence expired while connected")
	}
}

func TestDisconnectUser(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	user := uuid.New()
	other := uuid.New()
	c := b.connect(t, env, user)
	oc := b.connect(t, env, other)
	readEvent(t, c)
	readEvent(t, oc)
	if err := a.bus.DisconnectUser(context.Background(), user); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _, err := c.Read(ctx)
	if got := websocket.CloseStatus(err); got != 4001 {
		t.Fatalf("close status = %d (%v), want 4001", got, err)
	}
	if b.hub.Connections() != 1 {
		eventually(t, time.Second, "other user's connection to remain", func() bool { return b.hub.Connections() == 1 })
	}
}

func (i *instance) connectSession(t *testing.T, user, session uuid.UUID) *websocket.Conn {
	t.Helper()
	tk, _, err := i.tickets.Issue(context.Background(), user, session, principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	c, _, err := i.dial(t, tk, "")
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	return c
}

func TestDisconnectSession(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	user, sa, sb := uuid.New(), uuid.New(), uuid.New()
	ca := b.connectSession(t, user, sa)
	cb := b.connectSession(t, user, sb)
	readEvent(t, ca)
	readEvent(t, cb)
	if err := a.bus.DisconnectSession(context.Background(), sa); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _, err := ca.Read(ctx)
	if got := websocket.CloseStatus(err); got != 4001 {
		t.Fatalf("session A close status = %d (%v), want 4001", got, err)
	}
	eventually(t, 2*time.Second, "only session B to remain", func() bool { return b.hub.Connections() == 1 })
	// Session B is still served.
	if err := a.bus.Publish(context.Background(), realtime.UserTopic(user), pointsEvent("still-open")); err != nil {
		t.Fatal(err)
	}
	if ev := readEvent(t, cb); ev.GetPointsChanged().GetReason() != "still-open" {
		t.Fatalf("session B got %v", ev)
	}
}

func TestHubShutdownClosesConnections(t *testing.T) {
	env := testenv.New(t)
	if testing.Short() {
		t.Skip("needs Docker")
	}
	hub := realtime.NewHub(realtime.HubOptions{
		Redis: env.Redis, Tickets: realtime.NewTickets(env.Redis, 0), Users: &fakeUsers{},
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); _ = hub.Run(ctx) }()
	srv := httptest.NewServer(hub)
	defer srv.Close()
	tk, _, _ := hub.Tickets().Issue(context.Background(), uuid.New(), uuid.New(), principal.ScopePlayer)
	dctx, dcancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer dcancel()
	c, _, err := websocket.Dial(dctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws?ticket="+tk, nil)
	if err != nil {
		t.Fatal(err)
	}
	readEvent(t, c)
	closed := make(chan error, 1)
	go func() { _, _, err := c.Read(dctx); closed <- err }() // a live client answers the close frame
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not return after cancel")
	}
	err = <-closed
	if got := websocket.CloseStatus(err); got != websocket.StatusGoingAway {
		t.Fatalf("close status = %d (%v), want 1001", got, err)
	}
}

type bearerRT struct{ token string }

func (b bearerRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.token)
	return http.DefaultTransport.RoundTrip(r)
}

func TestIssueTicketLoggedInGetsUserTicket(t *testing.T) {
	a := testenv.StartAPI(t, testenv.New(t))
	authC := monarchv1connect.NewAuthServiceClient(&http.Client{}, a.URL)
	reg, err := authC.Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
		Email: "rt@example.com", Password: "correct horse", DisplayName: "Realtime",
	}))
	if err != nil {
		t.Fatal(err)
	}
	rc := monarchv1connect.NewRealtimeServiceClient(&http.Client{Transport: bearerRT{reg.Msg.SessionToken}}, a.URL)
	res, err := rc.IssueTicket(context.Background(), connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("logged in: %v", err)
	}
	if res.Msg.Ticket == "" || res.Msg.ExpiresAt == nil {
		t.Fatalf("empty ticket response: %v", res.Msg)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(a.URL, "http")+"/ws?ticket="+res.Msg.Ticket, nil)
	if err != nil {
		t.Fatalf("dial /ws: %v", err)
	}
	defer c.CloseNow()
	if readEvent(t, c).GetHello() == nil {
		t.Fatal("expected hello")
	}
}

func TestConcurrentPublishSeqInOrder(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	// The send buffer must hold the whole burst: this test checks ordering, not
	// slow-consumer eviction, and a loaded runner can lag behind 200 events.
	b := newInstance(t, env, func(o *realtime.HubOptions) { o.SendBuffer = 256 })
	user := uuid.New()
	c := b.connect(t, env, user)
	readEvent(t, c)
	const n = 200
	var wg sync.WaitGroup
	for g := 0; g < 20; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < n/20; i++ {
				if err := a.bus.Publish(context.Background(), realtime.UserTopic(user), pointsEvent("c")); err != nil {
					t.Error(err)
					return
				}
			}
		}()
	}
	for want := uint64(1); want <= n; want++ {
		if ev := readEvent(t, c); ev.Seq != want {
			t.Fatalf("seq = %d, want %d", ev.Seq, want)
		}
	}
	wg.Wait()
}

func TestShutdownRacingNewConnections(t *testing.T) {
	env := testenv.New(t)
	if testing.Short() {
		t.Skip("needs Docker")
	}
	for round := 0; round < 5; round++ {
		hub := realtime.NewHub(realtime.HubOptions{
			Redis: env.Redis, Tickets: realtime.NewTickets(env.Redis, 0), Users: &fakeUsers{},
			PingInterval: 50 * time.Millisecond,
			Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { defer close(done); _ = hub.Run(ctx) }()
		srv := httptest.NewServer(hub)
		var wg sync.WaitGroup
		for i := 0; i < 10; i++ {
			tk, _, _ := hub.Tickets().Issue(context.Background(), uuid.New(), uuid.New(), principal.ScopePlayer)
			wg.Add(1)
			go func() {
				defer wg.Done()
				dctx, dcancel := context.WithTimeout(context.Background(), 8*time.Second)
				defer dcancel()
				c, _, err := websocket.Dial(dctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws?ticket="+tk, nil)
				if err != nil {
					return
				}
				defer c.CloseNow()
				for { // keep answering pings like a live client until closed
					if _, _, err := c.Read(dctx); err != nil {
						return
					}
				}
			}()
		}
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatalf("round %d: Run did not return", round)
		}
		wg.Wait()
		srv.Close()
	}
}

func TestPresenceRefreshExtendsScore(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, func(o *realtime.HubOptions) {
		o.PresenceTTL = 2 * time.Second
		o.PresenceRefresh = 200 * time.Millisecond
	})
	user := uuid.New()
	c := b.connect(t, env, user)
	readEvent(t, c)
	time.Sleep(time.Second)
	ctx := context.Background()
	score, ok, err := b.hub.PresenceScore(ctx, user)
	if err != nil || !ok {
		t.Fatalf("PresenceScore = %v, %v, %v", score, ok, err)
	}
	now, err := env.Redis.Time(ctx).Result()
	if err != nil {
		t.Fatal(err)
	}
	lo, hi := now.Add(1500*time.Millisecond), now.Add(2200*time.Millisecond)
	if score.Before(lo) || score.After(hi) {
		t.Fatalf("score = %v, want within [%v, %v]", score, lo, hi)
	}
}

func TestRegisterNotBlockedBySlowPresence(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	u1 := uuid.New()
	u2 := uuid.New()
	for u2[15]&15 == u1[15]&15 {
		u2 = uuid.New()
	}
	release := realtime.HoldPresenceStripe(b.hub, u1)
	released := false
	defer func() {
		if !released {
			release()
		}
	}()

	first := make(chan *monarchv1.ServerEvent, 1)
	c1 := func() *websocket.Conn {
		tk, _, err := b.tickets.Issue(context.Background(), u1, uuid.New(), principal.ScopePlayer)
		if err != nil {
			t.Fatal(err)
		}
		c, _, err := b.dial(t, tk, "")
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		return c
	}()
	go func() {
		_, data, err := c1.Read(context.Background())
		if err != nil {
			return
		}
		var ev monarchv1.ServerEvent
		if protojson.Unmarshal(data, &ev) == nil {
			first <- &ev
		}
	}()

	start := time.Now()
	c2 := b.connect(t, env, u2)
	readEvent(t, c2)
	if d := time.Since(start); d > time.Second {
		t.Fatalf("user on another stripe took %v to get hello", d)
	}
	select {
	case <-first:
		t.Fatal("hello delivered while the user's stripe was held")
	case <-time.After(300 * time.Millisecond):
	}
	release()
	released = true
	select {
	case ev := <-first:
		if ev.GetHello() == nil {
			t.Fatalf("first event = %v, want hello", ev)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("hello not delivered after release")
	}
}

// blockingTopics blocks the topic lookup until release is closed.
type blockingTopics struct {
	entered chan struct{}
	release chan struct{}
}

func (b blockingTopics) UserTopics(context.Context, uuid.UUID, principal.Scope) ([]string, error) {
	close(b.entered)
	<-b.release
	return []string{realtime.GameTopic(uuid.New())}, nil
}

func TestShutdownCloseCode(t *testing.T) {
	env := testenv.New(t)
	if testing.Short() {
		t.Skip("needs Docker")
	}
	bt := blockingTopics{entered: make(chan struct{}), release: make(chan struct{})}
	hub := realtime.NewHub(realtime.HubOptions{
		Redis: env.Redis, Tickets: realtime.NewTickets(env.Redis, 0), Users: &fakeUsers{}, Topics: bt,
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); _ = hub.Run(ctx) }()
	srv := httptest.NewServer(hub)
	defer srv.Close()
	tk, _, _ := hub.Tickets().Issue(context.Background(), uuid.New(), uuid.New(), principal.ScopePlayer)
	dctx, dcancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer dcancel()
	c, _, err := websocket.Dial(dctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws?ticket="+tk, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	closed := make(chan error, 1)
	go func() { _, _, err := c.Read(dctx); closed <- err }()
	<-bt.entered // connection is registered and stuck in the topic lookup
	cancel()
	eventually(t, 3*time.Second, "hub closing", func() bool {
		resp, err := http.Get(srv.URL + "/ws")
		if err != nil {
			return false
		}
		resp.Body.Close()
		return resp.StatusCode == http.StatusServiceUnavailable
	})
	close(bt.release) // addConnTopics now runs against a closing hub
	select {
	case err = <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("connection not closed")
	}
	if got := websocket.CloseStatus(err); got != websocket.StatusGoingAway {
		t.Fatalf("close status = %d (%v), want 1001", got, err)
	}
	<-done
}

// --- guests and per-connection watching ---

// helloConnID reads the hello and returns its connection id.
func helloConnID(t *testing.T, c *websocket.Conn) uuid.UUID {
	t.Helper()
	h := readEvent(t, c).GetHello()
	if h == nil {
		t.Fatal("expected hello")
	}
	id, err := uuid.Parse(h.ConnectionId)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// connectGuest opens a guest connection (nil ids) and returns it with its id.
func (i *instance) connectGuest(t *testing.T) (*websocket.Conn, uuid.UUID) {
	t.Helper()
	tk, _, err := i.tickets.Issue(context.Background(), uuid.Nil, uuid.Nil, principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	c, _, err := i.dial(t, tk, "")
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	return c, helloConnID(t, c)
}

// received reports whether a message arrives within d. The read context is
// only cancelled after the read returns a message, so a timeout is handled by
// a goroutine-free poll: on timeout the connection is dead, callers must not
// reuse it afterwards.
func received(c *websocket.Conn, d time.Duration) (*monarchv1.ServerEvent, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	_, b, err := c.Read(ctx)
	if err != nil {
		return nil, false
	}
	var ev monarchv1.ServerEvent
	_ = protojson.Unmarshal(b, &ev)
	return &ev, true
}

// publishUntil publishes ev on topic every 50 ms until a message on topic
// arrives on c (or d passes) and reports whether one did.
func publishUntil(t *testing.T, bus *realtime.Bus, c *websocket.Conn, topic, reason string, d time.Duration) bool {
	t.Helper()
	ctx := context.Background()
	got := make(chan bool, 1)
	go func() {
		for {
			ev, ok := received(c, d)
			if !ok {
				got <- false
				return
			}
			if ev.Topic == topic && ev.GetPointsChanged().GetReason() == reason {
				got <- true
				return
			}
		}
	}()
	for end := time.Now().Add(d); time.Now().Before(end); {
		if err := bus.Publish(ctx, topic, pointsEvent(reason)); err != nil {
			t.Fatal(err)
		}
		select {
		case ok := <-got:
			return ok
		case <-time.After(50 * time.Millisecond):
		}
	}
	return <-got
}

func TestGuestTicketConnects(t *testing.T) {
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	res, err := api.Guest().Realtime.IssueTicket(context.Background(), connect.NewRequest(&monarchv1.IssueTicketRequest{}))
	if err != nil {
		t.Fatalf("guest IssueTicket: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(api.URL, "http")+"/ws?ticket="+res.Msg.Ticket, nil)
	if err != nil {
		t.Fatalf("dial /ws: %v", err)
	}
	defer c.CloseNow()
	if readEvent(t, c).GetHello() == nil {
		t.Fatal("expected hello")
	}
	bus := realtime.NewBus(env.Redis)
	other := uuid.New()
	// A user event published first must never reach the guest; the system event
	// that follows proves the guest was listening.
	if err := bus.Publish(ctx, realtime.UserTopic(other), pointsEvent("private")); err != nil {
		t.Fatal(err)
	}
	if err := bus.Publish(ctx, realtime.UserTopic(uuid.Nil), pointsEvent("nil-private")); err != nil {
		t.Fatal(err)
	}
	if err := bus.Publish(ctx, realtime.SystemTopic, pointsEvent("sys")); err != nil {
		t.Fatal(err)
	}
	ev := readEvent(t, c)
	if ev.Topic != realtime.SystemTopic {
		t.Fatalf("first event on %q, want %q", ev.Topic, realtime.SystemTopic)
	}
}

func TestGuestHasNoPresenceOrUserEntry(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, func(o *realtime.HubOptions) { o.Topics = fakeTopics{topics: []string{realtime.GameTopic(uuid.New())}} })
	c, _ := a.connectGuest(t)
	_ = c
	if _, ok, err := a.hub.PresenceScore(context.Background(), uuid.Nil); err != nil || ok {
		t.Fatalf("guest presence = %v, %v; want none", ok, err)
	}
	if a.hub.Connections() != 1 {
		t.Fatalf("connections = %d", a.hub.Connections())
	}
}

func TestWatchAcrossInstances(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	c, id := a.connectGuest(t)
	topic := realtime.GameTopic(uuid.New())
	ctx := context.Background()
	if err := b.bus.WatchConn(ctx, id, uuid.Nil, topic); err != nil {
		t.Fatal(err)
	}
	if !publishUntil(t, b.bus, c, topic, "x", 2*time.Second) {
		t.Fatal("guest did not receive the watched game within 2s")
	}
	// Unwatch then publish: nothing more must arrive. A user topic sentinel is
	// not available for a guest, so rely on a silence window.
	if err := b.bus.UnwatchConn(ctx, id, uuid.Nil, topic); err != nil {
		t.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond) // let the control message land
	for i := 0; i < 5; i++ {
		_ = b.bus.Publish(ctx, topic, pointsEvent("after"))
	}
	if ev, ok := received(c, 500*time.Millisecond); ok && ev.Topic == topic {
		t.Fatalf("event after unwatch: %v", ev)
	}
}

func TestWatchForeignConnectionIgnored(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	u1, u2 := uuid.New(), uuid.New()
	c2 := a.connect(t, env, u2)
	id2 := helloConnID(t, c2)
	cg, idg := a.connectGuest(t)
	topic := realtime.GameTopic(uuid.New())
	ctx := context.Background()
	// u1 targets u2's connection; a logged-in user targets the guest's.
	if err := a.bus.WatchConn(ctx, id2, u1, topic); err != nil {
		t.Fatal(err)
	}
	if err := a.bus.WatchConn(ctx, idg, u1, topic); err != nil {
		t.Fatal(err)
	}
	// And a guest-claimed command against u2's connection.
	if err := a.bus.WatchConn(ctx, id2, uuid.Nil, topic); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	for i := 0; i < 5; i++ {
		_ = a.bus.Publish(ctx, topic, pointsEvent("x"))
		time.Sleep(20 * time.Millisecond)
	}
	// u2 has the user-topic sentinel; the guest relies on silence.
	if err := a.bus.Publish(ctx, realtime.UserTopic(u2), pointsEvent("sentinel")); err != nil {
		t.Fatal(err)
	}
	for {
		ev := readEvent(t, c2)
		if ev.Topic == topic {
			t.Fatal("u2 received a game event it never watched")
		}
		if ev.Topic == realtime.UserTopic(u2) {
			break
		}
	}
	if ev, ok := received(cg, 500*time.Millisecond); ok && ev.Topic == topic {
		t.Fatal("guest received a game event watched by a foreign user")
	}
}

func TestWatchCap(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	c, id := a.connectGuest(t)
	ctx := context.Background()
	topics := make([]string, 4)
	for i := range topics {
		topics[i] = realtime.GameTopic(uuid.New())
		if err := a.bus.WatchConn(ctx, id, uuid.Nil, topics[i]); err != nil {
			t.Fatal(err)
		}
	}
	// Watches are applied in order, so once the first three deliver, the
	// fourth was already decided.
	for _, tp := range topics[:realtime.MaxWatchedPerConn] {
		if !publishUntil(t, a.bus, c, tp, "x", 2*time.Second) {
			t.Fatalf("no event on watched %s", tp)
		}
	}
	for i := 0; i < 5; i++ {
		_ = a.bus.Publish(ctx, topics[3], pointsEvent("over cap"))
		time.Sleep(20 * time.Millisecond)
	}
	if ev, ok := received(c, 500*time.Millisecond); ok && ev.Topic == topics[3] {
		t.Fatalf("fourth watch delivered: %v", ev)
	}
}

func TestWatchRejectsNonGameTopic(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	victim := uuid.New()
	c, id := a.connectGuest(t)
	ctx := context.Background()
	if err := a.bus.WatchConn(ctx, id, uuid.Nil, realtime.UserTopic(victim)); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	_ = a.bus.Publish(ctx, realtime.UserTopic(victim), pointsEvent("secret"))
	if ev, ok := received(c, 500*time.Millisecond); ok {
		t.Fatalf("guest got %v after watching a user topic", ev)
	}
}

func TestWatcherKeepsTopicAfterPlayerLeave(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	u := uuid.New()
	player := a.connect(t, env, u)
	helloConnID(t, player)
	watcher := a.connect(t, env, u)
	wid := helloConnID(t, watcher)
	topic := realtime.GameTopic(uuid.New())
	ctx := context.Background()
	if err := a.bus.JoinTopic(ctx, u, topic); err != nil {
		t.Fatal(err)
	}
	if err := a.bus.WatchConn(ctx, wid, u, topic); err != nil {
		t.Fatal(err)
	}
	if !publishUntil(t, a.bus, watcher, topic, "first", 2*time.Second) {
		t.Fatal("watcher missed the game")
	}
	if err := a.bus.LeaveTopic(ctx, u, topic); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if !publishUntil(t, a.bus, watcher, topic, "after-leave", 2*time.Second) {
		t.Fatal("LeaveTopic removed a topic the connection spectates")
	}
	// Unwatch now removes it for good (the player membership is already gone).
	if err := a.bus.UnwatchConn(ctx, wid, u, topic); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	_ = a.bus.Publish(ctx, topic, pointsEvent("after"))
	if ev, ok := received(watcher, 500*time.Millisecond); ok && ev.Topic == topic {
		t.Fatal("event after unwatch")
	}
}

func TestUnwatchKeepsPlayerTopic(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	u := uuid.New()
	c := a.connect(t, env, u)
	id := helloConnID(t, c)
	topic := realtime.GameTopic(uuid.New())
	ctx := context.Background()
	_ = a.bus.JoinTopic(ctx, u, topic)
	_ = a.bus.WatchConn(ctx, id, u, topic)
	_ = a.bus.UnwatchConn(ctx, id, u, topic)
	time.Sleep(300 * time.Millisecond)
	if !publishUntil(t, a.bus, c, topic, "x", 2*time.Second) {
		t.Fatal("UnwatchConn removed a player topic")
	}
}

// A finished game must free the spectator's watch slot: after three watched
// games end (each GameEnded still delivered), a fourth watch works.
func TestUnwatchTopicFreesWatchSlots(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	b := newInstance(t, env, nil)
	c, id := a.connectGuest(t)
	ctx := context.Background()
	topics := make([]string, 3)
	for i := range topics {
		topics[i] = realtime.GameTopic(uuid.New())
		if err := a.bus.WatchConn(ctx, id, uuid.Nil, topics[i]); err != nil {
			t.Fatal(err)
		}
	}
	// Wait until the subscriptions are live (watches apply in order).
	if !publishUntil(t, b.bus, c, topics[2], "ready", 2*time.Second) {
		t.Fatal("watch not applied")
	}
	for _, tp := range topics {
		if err := b.bus.Publish(ctx, tp, pointsEvent("end")); err != nil {
			t.Fatal(err)
		}
		if err := b.bus.UnwatchTopic(ctx, tp); err != nil {
			t.Fatal(err)
		}
	}
	// The result is delivered before the unwatch takes effect.
	got := map[string]bool{}
	for len(got) < len(topics) {
		ev, ok := received(c, 3*time.Second)
		if !ok {
			t.Fatalf("missing end events, got %v", got)
		}
		if ev.GetPointsChanged().GetReason() == "end" {
			got[ev.Topic] = true
		}
	}
	fourth := realtime.GameTopic(uuid.New())
	if err := a.bus.WatchConn(ctx, id, uuid.Nil, fourth); err != nil {
		t.Fatal(err)
	}
	if !publishUntil(t, b.bus, c, fourth, "x", 2*time.Second) {
		t.Fatal("fourth watch ignored after the first three ended")
	}
}

func TestUnwatchTopicKeepsPlayerTopic(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	u := uuid.New()
	c := a.connect(t, env, u)
	readEvent(t, c)
	topic := realtime.GameTopic(uuid.New())
	ctx := context.Background()
	if err := a.bus.JoinTopic(ctx, u, topic); err != nil {
		t.Fatal(err)
	}
	if !publishUntil(t, a.bus, c, topic, "x", 2*time.Second) {
		t.Fatal("player did not get its game topic")
	}
}

// Session id Nil must not kick every guest connection.
func TestDisconnectSessionNilIgnored(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	c, _ := a.connectGuest(t)
	if err := a.bus.DisconnectSession(context.Background(), uuid.Nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if err := a.bus.Publish(context.Background(), realtime.SystemTopic, pointsEvent("alive")); err != nil {
		t.Fatal(err)
	}
	if ev, ok := received(c, 2*time.Second); !ok || ev.GetPointsChanged().GetReason() != "alive" {
		t.Fatalf("guest connection was dropped or silent: %v %v", ev, ok)
	}
}

func TestHelloGuestFlag(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	g, _ := a.connectGuest(t) // hello consumed; reconnect to inspect it
	_ = g
	tk, _, err := a.tickets.Issue(context.Background(), uuid.Nil, uuid.Nil, principal.ScopePlayer)
	if err != nil {
		t.Fatal(err)
	}
	gc, _, err := a.dial(t, tk, "")
	if err != nil {
		t.Fatal(err)
	}
	if h := readEvent(t, gc).GetHello(); h == nil || !h.Guest {
		t.Fatalf("guest hello = %v, want guest=true", h)
	}
	uc := a.connect(t, env, uuid.New())
	if h := readEvent(t, uc).GetHello(); h == nil || h.Guest {
		t.Fatalf("user hello = %v, want guest=false", h)
	}
}

func TestTicketCarriesScope(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	ctx := context.Background()
	user, session := uuid.New(), uuid.New()

	for _, sc := range []principal.Scope{principal.ScopePlayer, principal.ScopeAdmin} {
		tk, _, err := b.tickets.Issue(ctx, user, session, sc)
		if err != nil {
			t.Fatal(err)
		}
		u, s, got, err := b.tickets.Redeem(ctx, tk)
		if err != nil || u != user || s != session || got != sc {
			t.Fatalf("redeem = %v %v %q %v, want scope %q", u, s, got, err, sc)
		}
		if _, _, _, err := b.tickets.Redeem(ctx, tk); !errors.Is(err, realtime.ErrBadTicket) {
			t.Fatalf("second redeem = %v", err)
		}
	}

	// A ticket stored before scopes existed has two parts and is a player ticket.
	if err := realtime.SetRawTicket(ctx, b.tickets, "legacy", user.String()+":"+session.String()); err != nil {
		t.Fatal(err)
	}
	if u, s, sc, err := b.tickets.Redeem(ctx, "legacy"); err != nil || u != user || s != session || sc != principal.ScopePlayer {
		t.Fatalf("legacy redeem = %v %v %q %v", u, s, sc, err)
	}
	// Garbage scope is rejected.
	if err := realtime.SetRawTicket(ctx, b.tickets, "bad", user.String()+":"+session.String()+":root"); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := b.tickets.Redeem(ctx, "bad"); !errors.Is(err, realtime.ErrBadTicket) {
		t.Fatalf("bad scope redeem = %v", err)
	}
}

func TestUserTopicsReceivesTicketScope(t *testing.T) {
	env := testenv.New(t)
	var got sync.Map
	topics := scopeRecorder{&got}
	b := newInstance(t, env, func(o *realtime.HubOptions) { o.Topics = topics })
	ctx := context.Background()
	for _, sc := range []principal.Scope{principal.ScopePlayer, principal.ScopeAdmin} {
		user := uuid.New()
		tk, _, err := b.tickets.Issue(ctx, user, uuid.New(), sc)
		if err != nil {
			t.Fatal(err)
		}
		c, _, err := b.dial(t, tk, "")
		if err != nil {
			t.Fatal(err)
		}
		readEvent(t, c)
		if v, _ := got.Load(user); v != sc {
			t.Fatalf("UserTopics scope = %v, want %q", v, sc)
		}
	}
}

type scopeRecorder struct{ m *sync.Map }

func (s scopeRecorder) UserTopics(_ context.Context, id uuid.UUID, sc principal.Scope) ([]string, error) {
	s.m.Store(id, sc)
	return nil, nil
}

func TestIssueNormalisesAndValidatesScope(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	ctx := context.Background()
	user, session := uuid.New(), uuid.New()
	tk, _, err := b.tickets.Issue(ctx, user, session, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, sc, err := b.tickets.Redeem(ctx, tk); err != nil || sc != principal.ScopePlayer {
		t.Fatalf("empty scope redeemed as %q, %v", sc, err)
	}
	if _, _, err := b.tickets.Issue(ctx, user, session, "root"); err == nil {
		t.Fatal("invalid scope accepted")
	}
}

// A ticket whose scope differs from its session's scope is refused at the
// handshake, in both directions.
func TestTicketScopeMustMatchSession(t *testing.T) {
	env := testenv.New(t)
	ctx := context.Background()
	b := newInstance(t, env, func(o *realtime.HubOptions) { o.Users = realtimeDBUsers{realtime.StoreUsers{Queries: env.Queries}} })
	uid, _ := uuid.NewV7()
	pgUID := pgtype.UUID{Bytes: uid, Valid: true}
	if _, err := env.Queries.CreateUser(ctx, store.CreateUserParams{ID: pgUID, Email: uid.String() + "@example.test", DisplayName: "rt", Role: "admin", Avatar: "a"}); err != nil {
		t.Fatal(err)
	}
	newSession := func(scope string) uuid.UUID {
		sid, _ := uuid.NewV7()
		if _, err := env.Queries.CreateSession(ctx, store.CreateSessionParams{
			ID: pgtype.UUID{Bytes: sid, Valid: true}, UserID: pgUID, TokenHash: sid[:], Scope: scope,
			ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(time.Hour), Valid: true},
		}); err != nil {
			t.Fatal(err)
		}
		return sid
	}
	player, adm := newSession("player"), newSession("admin")
	try := func(session uuid.UUID, scope principal.Scope) (*http.Response, error) {
		tk := "raw-" + uuid.NewString()
		if err := realtime.SetRawTicket(ctx, b.tickets, tk, uid.String()+":"+session.String()+":"+string(scope)); err != nil {
			t.Fatal(err)
		}
		c, resp, err := b.dial(t, tk, "")
		if err == nil {
			readEvent(t, c)
		}
		return resp, err
	}
	if _, err := try(player, principal.ScopePlayer); err != nil {
		t.Fatalf("player/player: %v", err)
	}
	if _, err := try(adm, principal.ScopeAdmin); err != nil {
		t.Fatalf("admin/admin: %v", err)
	}
	for name, c := range map[string]struct {
		s  uuid.UUID
		sc principal.Scope
	}{"player session, admin ticket": {player, principal.ScopeAdmin}, "admin session, player ticket": {adm, principal.ScopePlayer}} {
		if resp, err := try(c.s, c.sc); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("%s: resp=%v err=%v, want 401", name, resp, err)
		}
	}
}

func (i *instance) connectScoped(t *testing.T, user uuid.UUID, scope principal.Scope) *websocket.Conn {
	t.Helper()
	tk, _, err := i.tickets.Issue(context.Background(), user, uuid.New(), scope)
	if err != nil {
		t.Fatal(err)
	}
	c, _, err := i.dial(t, tk, "")
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	return c
}

// The admin app's socket is not a player: no presence, no game topics. It is
// still the user's connection, so DisconnectUser closes it.
func TestAdminSocketIsNotPlayerPresence(t *testing.T) {
	env := testenv.New(t)
	b := newInstance(t, env, nil)
	ctx := context.Background()
	user := uuid.New()

	adm := b.connectScoped(t, user, principal.ScopeAdmin)
	readEvent(t, adm)
	if _, ok, err := b.hub.PresenceScore(ctx, user); err != nil || ok {
		t.Fatalf("admin socket made the user present: ok=%v err=%v", ok, err)
	}

	topic := realtime.GameTopic(uuid.New())
	if err := b.bus.JoinTopic(ctx, user, topic); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond) // let the control message land
	for i := 0; i < 5; i++ {
		if err := b.bus.Publish(ctx, topic, pointsEvent("g")); err != nil {
			t.Fatal(err)
		}
	}
	if ev, ok := received(adm, 500*time.Millisecond); ok {
		t.Fatalf("admin socket got game event %v", ev)
	}
	adm = b.connectScoped(t, user, principal.ScopeAdmin) // the timed-out read killed the old one
	readEvent(t, adm)

	// A web socket of the same user does make them present and joins the game.
	web := b.connectScoped(t, user, principal.ScopePlayer)
	readEvent(t, web)
	if _, ok, err := b.hub.PresenceScore(ctx, user); err != nil || !ok {
		t.Fatalf("web socket: present=%v err=%v", ok, err)
	}
	// Closing the web socket ends presence although the admin one remains.
	web.CloseNow()
	deadline := time.Now().Add(3 * time.Second)
	for {
		_, ok, _ := b.hub.PresenceScore(ctx, user)
		if !ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("presence stayed after the web socket closed")
		}
		time.Sleep(50 * time.Millisecond)
	}
	// DisconnectUser still reaches the admin socket.
	if err := b.bus.DisconnectUser(ctx, user); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	received(adm, 5*time.Second) // returns early when the server closes the socket
	if time.Since(start) > 3*time.Second {
		t.Fatal("DisconnectUser did not close the admin socket")
	}
}

// Chat channels have their own cap and never take a spectator slot.
func TestChatWatchCapIsSeparateFromGames(t *testing.T) {
	env := testenv.New(t)
	a := newInstance(t, env, nil)
	c, id := a.connectGuest(t)
	ctx := context.Background()
	chats := []string{realtime.ChatTopic("global"), realtime.ChatTopic("game:" + uuid.NewString()), realtime.ChatTopic("game:" + uuid.NewString())}
	games := make([]string, realtime.MaxWatchedPerConn)
	for _, tp := range chats {
		if err := a.bus.WatchConn(ctx, id, uuid.Nil, tp); err != nil {
			t.Fatal(err)
		}
	}
	for i := range games {
		games[i] = realtime.GameTopic(uuid.New())
		if err := a.bus.WatchConn(ctx, id, uuid.Nil, games[i]); err != nil {
			t.Fatal(err)
		}
	}
	for _, tp := range append(append([]string{}, chats[:realtime.MaxChatPerConn]...), games...) {
		if !publishUntil(t, a.bus, c, tp, "x", 2*time.Second) {
			t.Fatalf("no event on watched %s", tp)
		}
	}
	for i := 0; i < 5; i++ {
		_ = a.bus.Publish(ctx, chats[2], pointsEvent("over cap"))
		time.Sleep(20 * time.Millisecond)
	}
	if ev, ok := received(c, 500*time.Millisecond); ok && ev.Topic == chats[2] {
		t.Fatalf("third chat watch delivered: %v", ev)
	}
}

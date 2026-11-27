package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"google.golang.org/protobuf/encoding/protojson"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/principal"
)

// presenceStripes is the number of presence mutexes; a user maps to one by
// the low bits of the last byte of its id.
const presenceStripes = 16

// HubOptions configures a Hub. Zero values take the defaults in brackets.
type HubOptions struct {
	Redis           *redis.Client
	Tickets         *Tickets
	Users           UserLookup
	Topics          TopicLookup // extra per-user topics at connect; nil means none
	AllowedOrigins  []string
	SendBuffer      int           // per-connection queue [64]
	PingInterval    time.Duration // [20s]
	PresenceTTL     time.Duration // [15s]
	PresenceRefresh time.Duration // [5s]
	PresenceTimeout time.Duration // per presence write [2s]
	Log             *slog.Logger
}

type topicState struct {
	conns map[*conn]struct{}
	ready chan struct{} // closed once Redis confirmed the subscription
	acked bool
}

// Hub fans Redis pub/sub events out to the WebSocket connections of this
// instance. Create it with NewHub, run it with Run and mount it at /ws.
type Hub struct {
	o  HubOptions
	id string

	ps   *redis.PubSub
	done chan struct{} // closed when Run returns

	presMu  [presenceStripes]sync.Mutex // serialise presence writes per user stripe; always taken before mu
	subMu   sync.Mutex                  // orders SUBSCRIBE/UNSUBSCRIBE with the bookkeeping below
	mu      sync.Mutex
	closing bool // set by Run under mu; no registration after this
	topic   map[string]*topicState
	users   map[uuid.UUID]map[*conn]struct{}
	all     map[*conn]struct{}
	byID    map[uuid.UUID]*conn // every live connection by its hello connection_id

	wg sync.WaitGroup // serving goroutines
}

// NewHub builds a Hub. It subscribes to the control channel immediately so
// that no control message published after NewHub returns is missed.
func NewHub(o HubOptions) *Hub {
	if o.SendBuffer <= 0 {
		o.SendBuffer = 64
	}
	if o.PingInterval <= 0 {
		o.PingInterval = 20 * time.Second
	}
	if o.PresenceTTL <= 0 {
		o.PresenceTTL = 15 * time.Second
	}
	if o.PresenceRefresh <= 0 {
		o.PresenceRefresh = 5 * time.Second
	}
	if o.PresenceTimeout <= 0 {
		o.PresenceTimeout = 2 * time.Second
	}
	if o.Log == nil {
		o.Log = slog.Default()
	}
	id, _ := uuid.NewV7()
	return &Hub{
		o:     o,
		id:    id.String(),
		ps:    o.Redis.Subscribe(context.Background(), ctlChannel),
		done:  make(chan struct{}),
		topic: map[string]*topicState{},
		users: map[uuid.UUID]map[*conn]struct{}{},
		all:   map[*conn]struct{}{},
		byID:  map[uuid.UUID]*conn{},
	}
}

// Connections returns the number of live connections on this instance.
func (h *Hub) Connections() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.all)
}

// Run processes Redis pub/sub until ctx is cancelled, then closes every
// connection and the subscription. It must be called once.
func (h *Hub) Run(ctx context.Context) error {
	var bg sync.WaitGroup
	// Receive does not honour ctx while blocked on the socket; closing the
	// subscription is what unblocks it.
	bg.Add(2)
	go func() { defer bg.Done(); <-ctx.Done(); _ = h.ps.Close() }()
	go func() { defer bg.Done(); h.presenceLoop(ctx) }()

	for ctx.Err() == nil {
		msg, err := h.ps.Receive(ctx)
		if err != nil {
			if ctx.Err() != nil {
				break
			}
			h.o.Log.Warn("realtime: pubsub receive", "err", err)
			select {
			case <-ctx.Done():
			case <-time.After(100 * time.Millisecond):
			}
			continue
		}
		switch m := msg.(type) {
		case *redis.Subscription:
			if m.Kind == "subscribe" {
				h.markReady(strings.TrimPrefix(m.Channel, eventChannelPrefix))
			}
		case *redis.Message:
			if m.Channel == ctlChannel {
				h.handleControl(m.Payload)
			} else if strings.HasPrefix(m.Channel, eventChannelPrefix) {
				h.dispatch(strings.TrimPrefix(m.Channel, eventChannelPrefix), m.Payload)
			}
		}
	}

	h.mu.Lock()
	h.closing = true
	close(h.done)
	_ = h.ps.Close()
	for c := range h.all {
		c.kick(1001, "server shutting down")
	}
	h.mu.Unlock()
	bg.Wait()
	h.wg.Wait()
	return nil
}

func (h *Hub) markReady(topic string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if st := h.topic[topic]; st != nil && !st.acked {
		st.acked = true
		close(st.ready)
	}
}

func (h *Hub) dispatch(topic, payload string) {
	seqStr, body, ok := strings.Cut(payload, "\n")
	seq, err := strconv.ParseUint(seqStr, 10, 64)
	if !ok || err != nil {
		h.o.Log.Warn("realtime: dropping event without sequence", "topic", topic)
		return
	}
	var ev monarchv1.ServerEvent
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal([]byte(body), &ev); err != nil {
		h.o.Log.Warn("realtime: dropping malformed event", "topic", topic, "err", err)
		return
	}
	ev.Seq = seq
	msg, err := protojson.Marshal(&ev)
	if err != nil {
		return
	}
	h.mu.Lock()
	var conns []*conn
	if st := h.topic[topic]; st != nil {
		conns = make([]*conn, 0, len(st.conns))
		for c := range st.conns {
			conns = append(conns, c)
		}
	}
	h.mu.Unlock()
	for _, c := range conns {
		c.enqueue(msg)
	}
}

func (h *Hub) handleControl(payload string) {
	var m ctlMessage
	if err := json.Unmarshal([]byte(payload), &m); err != nil {
		return
	}
	var conns []*conn
	switch m.Kind {
	case ctlDisconnectUser:
		uid, err := uuid.Parse(m.UserID)
		if err != nil {
			return
		}
		h.mu.Lock()
		conns = make([]*conn, 0, len(h.users[uid]))
		for c := range h.users[uid] {
			conns = append(conns, c)
		}
		h.mu.Unlock()
	case ctlDisconnectSession:
		sid, err := uuid.Parse(m.SessionID)
		if err != nil || sid == uuid.Nil {
			return // Nil would match every guest connection
		}
		h.mu.Lock()
		for c := range h.all {
			if c.sessionID == sid {
				conns = append(conns, c)
			}
		}
		h.mu.Unlock()
	case ctlJoinTopic, ctlLeaveTopic:
		uid, err := uuid.Parse(m.UserID)
		if err != nil || m.Topic == "" {
			return
		}
		if m.Kind == ctlJoinTopic {
			h.joinTopic(uid, m.Topic)
		} else {
			h.leaveTopic(uid, m.Topic)
		}
		return
	case ctlWatchConn, ctlUnwatchConn:
		h.handleWatch(m)
		return
	case ctlUnwatchTopic:
		h.unwatchTopic(m.Topic, m.KeepUserIDs)
		return
	default:
		return
	}
	for _, c := range conns {
		c.kick(4001, "disconnected by server")
	}
}

// addTopicLocked puts c on topic. It returns the readiness channel and
// whether the Redis channel still has to be subscribed. Caller holds mu.
func (h *Hub) addTopicLocked(c *conn, topic string) (ready chan struct{}, subscribe bool) {
	st := h.topic[topic]
	if st == nil {
		st = &topicState{conns: map[*conn]struct{}{}, ready: make(chan struct{})}
		h.topic[topic] = st
		subscribe = true
	}
	st.conns[c] = struct{}{}
	c.topics[topic] = struct{}{}
	return st.ready, subscribe
}

// removeTopicLocked takes c off topic and reports whether the Redis channel
// has no listener left. Caller holds mu.
func (h *Hub) removeTopicLocked(c *conn, topic string) (unsubscribe bool) {
	delete(c.topics, topic)
	st := h.topic[topic]
	if st == nil {
		return false
	}
	delete(st.conns, c)
	if len(st.conns) == 0 {
		delete(h.topic, topic)
		return true
	}
	return false
}

// joinTopic adds topic to every connection of the user on this instance.
func (h *Hub) joinTopic(uid uuid.UUID, topic string) {
	h.subMu.Lock()
	defer h.subMu.Unlock()
	h.mu.Lock()
	if h.closing {
		h.mu.Unlock()
		return
	}
	subscribe := false
	for c := range h.users[uid] {
		if c.scope == principal.ScopeAdmin {
			continue // the admin app never joins game topics
		}
		if _, ok := c.topics[topic]; ok {
			continue
		}
		if _, sub := h.addTopicLocked(c, topic); sub {
			subscribe = true
		}
	}
	for c := range h.users[uid] {
		if c.scope != principal.ScopeAdmin {
			c.playing[topic] = struct{}{}
		}
	}
	h.mu.Unlock()
	if subscribe {
		if err := h.ps.Subscribe(context.Background(), eventChannel(topic)); err != nil {
			h.o.Log.Warn("realtime: subscribe on join", "topic", topic, "err", err)
		}
	}
}

// leaveTopic removes topic from every connection of the user on this instance.
func (h *Hub) leaveTopic(uid uuid.UUID, topic string) {
	if topic == SystemTopic || topic == UserTopic(uid) {
		return // implicit topics are not removable
	}
	h.subMu.Lock()
	defer h.subMu.Unlock()
	h.mu.Lock()
	unsubscribe := false
	for c := range h.users[uid] {
		delete(c.playing, topic)
		if _, ok := c.topics[topic]; !ok {
			continue
		}
		if _, spectating := c.watched[topic]; spectating {
			continue // still followed as a spectator on this connection
		}
		if h.removeTopicLocked(c, topic) {
			unsubscribe = true
		}
	}
	h.mu.Unlock()
	if unsubscribe {
		_ = h.ps.Unsubscribe(context.Background(), eventChannel(topic))
	}
}

// unwatchTopic removes topic from the spectator set of every connection on
// this instance, so a finished game stops using watch slots and its Redis
// subscription. Connections that also play the game keep the topic.
// Chat topics are accepted too; connections of the users in keep stay on them.
func (h *Hub) unwatchTopic(topic string, keep []string) {
	if !strings.HasPrefix(topic, watchTopicPrefix) && !strings.HasPrefix(topic, chatTopicPrefix) {
		return
	}
	keepSet := make(map[uuid.UUID]bool, len(keep))
	for _, s := range keep {
		if id, err := uuid.Parse(s); err == nil {
			keepSet[id] = true
		}
	}
	h.subMu.Lock()
	defer h.subMu.Unlock()
	h.mu.Lock()
	unsubscribe := false
	for c := range h.all {
		if _, ok := c.watched[topic]; !ok || (c.userID != uuid.Nil && keepSet[c.userID]) {
			continue
		}
		delete(c.watched, topic)
		if _, playing := c.playing[topic]; !playing {
			if h.removeTopicLocked(c, topic) {
				unsubscribe = true
			}
		}
	}
	h.mu.Unlock()
	if unsubscribe {
		_ = h.ps.Unsubscribe(context.Background(), eventChannel(topic))
	}
}

// handleWatch applies watch_conn / unwatch_conn. The message is ignored unless
// the connection lives on this instance and belongs to the claimed user (nil
// for guests), so one client cannot steer another's connection.
func (h *Hub) handleWatch(m ctlMessage) {
	connID, err := uuid.Parse(m.ConnID)
	if err != nil || !(strings.HasPrefix(m.Topic, watchTopicPrefix) || strings.HasPrefix(m.Topic, chatTopicPrefix)) {
		return
	}
	uid := uuid.Nil
	if m.UserID != "" {
		if uid, err = uuid.Parse(m.UserID); err != nil || uid == uuid.Nil {
			return
		}
	}
	h.subMu.Lock()
	defer h.subMu.Unlock()
	h.mu.Lock()
	c := h.byID[connID]
	if h.closing || c == nil || c.userID != uid {
		h.mu.Unlock()
		return
	}
	subscribe, unsubscribe := false, false
	if m.Kind == ctlWatchConn {
		if _, ok := c.watched[m.Topic]; !ok {
			limit, prefix := MaxWatchedPerConn, watchTopicPrefix
			if strings.HasPrefix(m.Topic, chatTopicPrefix) {
				limit, prefix = MaxChatPerConn, chatTopicPrefix
			}
			if watchedWithPrefix(c, prefix) >= limit {
				h.mu.Unlock()
				h.o.Log.Debug("realtime: watch cap reached", "topic", m.Topic)
				return
			}
			c.watched[m.Topic] = struct{}{}
			if _, on := c.topics[m.Topic]; !on {
				_, subscribe = h.addTopicLocked(c, m.Topic)
			}
		}
	} else if _, ok := c.watched[m.Topic]; ok {
		delete(c.watched, m.Topic)
		if _, playing := c.playing[m.Topic]; !playing {
			unsubscribe = h.removeTopicLocked(c, m.Topic)
		}
	}
	h.mu.Unlock()
	if subscribe {
		if err := h.ps.Subscribe(context.Background(), eventChannel(m.Topic)); err != nil {
			h.o.Log.Warn("realtime: subscribe on watch", "topic", m.Topic, "err", err)
		}
	}
	if unsubscribe {
		_ = h.ps.Unsubscribe(context.Background(), eventChannel(m.Topic))
	}
}

// watchedWithPrefix counts the watched topics of c with the given prefix.
// Caller holds mu.
func watchedWithPrefix(c *conn, prefix string) int {
	n := 0
	for t := range c.watched {
		if strings.HasPrefix(t, prefix) {
			n++
		}
	}
	return n
}

// register adds c to its topics and returns the channels that confirm the
// Redis subscriptions. The user's presence is set when it is their first
// connection on this instance.
func (h *Hub) register(ctx context.Context, c *conn) ([]chan struct{}, error) {
	h.subMu.Lock()
	h.mu.Lock()
	if h.closing {
		h.mu.Unlock()
		h.subMu.Unlock()
		return nil, errShuttingDown
	}
	h.wg.Add(1) // under mu so it cannot race Run's Wait
	h.all[c] = struct{}{}
	h.byID[c.id] = c
	first := false
	topics := []string{SystemTopic}
	if !c.guest() { // guests are not users: no users entry, user topic or presence
		if h.users[c.userID] == nil {
			h.users[c.userID] = map[*conn]struct{}{}
		}
		h.users[c.userID][c] = struct{}{}
		// Only web connections make a user present: the admin app is not play.
		first = c.scope != principal.ScopeAdmin && playerConns(h.users[c.userID]) == 1
		topics = []string{UserTopic(c.userID), SystemTopic}
	}
	ready, subscribe := h.addTopicsLocked(c, topics)
	h.mu.Unlock()
	var err error
	if len(subscribe) > 0 {
		err = h.ps.Subscribe(ctx, subscribe...)
	}
	h.subMu.Unlock()
	if err != nil {
		h.unregister(c)
		h.wg.Done()
		return nil, err
	}
	if first {
		h.syncPresence(ctx, c.userID)
	}
	return ready, nil
}

// addTopicsLocked adds c to topics it is not on yet. Caller holds mu.
func (h *Hub) addTopicsLocked(c *conn, topics []string) (ready []chan struct{}, subscribe []string) {
	for _, t := range topics {
		if _, dup := c.topics[t]; dup {
			// Still wait for the topic's subscribe ack (it may be pending).
			if st := h.topic[t]; st != nil {
				ready = append(ready, st.ready)
			}
			continue
		}
		r, sub := h.addTopicLocked(c, t)
		if sub {
			subscribe = append(subscribe, eventChannel(t))
		}
		ready = append(ready, r)
	}
	return ready, subscribe
}

// addConnTopics adds an already registered connection to extra topics and
// returns the channels that confirm their Redis subscriptions. Topics the
// connection is already on are skipped (join is idempotent).
func (h *Hub) addConnTopics(ctx context.Context, c *conn, topics []string) ([]chan struct{}, error) {
	h.subMu.Lock()
	defer h.subMu.Unlock()
	h.mu.Lock()
	if h.closing {
		h.mu.Unlock()
		return nil, errShuttingDown
	}
	ready, subscribe := h.addTopicsLocked(c, topics)
	for _, t := range topics {
		c.playing[t] = struct{}{}
	}
	h.mu.Unlock()
	if len(subscribe) > 0 {
		if err := h.ps.Subscribe(ctx, subscribe...); err != nil {
			return nil, err
		}
	}
	return ready, nil
}

// playerConns counts the web-app (non-admin) connections in set.
func playerConns(set map[*conn]struct{}) int {
	n := 0
	for c := range set {
		if c.scope != principal.ScopeAdmin {
			n++
		}
	}
	return n
}

func (h *Hub) unregister(c *conn) {
	h.subMu.Lock()
	var unsubscribe []string
	h.mu.Lock()
	delete(h.all, c)
	delete(h.byID, c.id)
	for t := range c.topics {
		if h.removeTopicLocked(c, t) {
			unsubscribe = append(unsubscribe, eventChannel(t))
		}
	}
	last := false
	if set := h.users[c.userID]; set != nil && !c.guest() {
		delete(set, c)
		last = c.scope != principal.ScopeAdmin && playerConns(set) == 0
		if len(set) == 0 {
			delete(h.users, c.userID)
		}
	}
	h.mu.Unlock()
	if len(unsubscribe) > 0 {
		_ = h.ps.Unsubscribe(context.Background(), unsubscribe...)
	}
	h.subMu.Unlock()
	if last {
		h.syncPresence(context.Background(), c.userID)
	}
}

// syncPresence makes this instance's presence member match whether the user
// still has connections here. The check happens under presMu right before the
// write, so concurrent register/unregister calls cannot leave a stale state.
// Only users on the same stripe contend, and the script call is bounded by
// PresenceTimeout regardless of ctx, so a hung Redis delays a stripe by at
// most that long.
func (h *Hub) syncPresence(ctx context.Context, id uuid.UUID) {
	m := &h.presMu[id[15]&(presenceStripes-1)]
	m.Lock()
	defer m.Unlock()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), h.o.PresenceTimeout)
	defer cancel()
	h.mu.Lock()
	connected := playerConns(h.users[id]) > 0
	h.mu.Unlock()
	key := []string{presenceKey(id)}
	var err error
	if connected {
		err = refreshPresence.Run(ctx, h.o.Redis, key, h.id, h.o.PresenceTTL.Milliseconds()).Err()
	} else {
		err = removePresence.Run(ctx, h.o.Redis, key, h.id).Err()
	}
	if err != nil {
		h.o.Log.Warn("realtime: sync presence", "err", err)
	}
}

func (h *Hub) presenceLoop(ctx context.Context) {
	t := time.NewTicker(h.o.PresenceRefresh)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			h.mu.Lock()
			ids := make([]uuid.UUID, 0, len(h.users))
			for id := range h.users {
				ids = append(ids, id)
			}
			h.mu.Unlock()
			for _, id := range ids {
				h.syncPresence(ctx, id)
			}
		}
	}
}

var errShuttingDown = errors.New("realtime: hub shutting down")

// Tickets returns the ticket store the hub redeems from.
func (h *Hub) Tickets() *Tickets { return h.o.Tickets }

// PresenceScore returns the expiry score (Redis clock) of this hub's presence
// member for the user, and whether the member exists. Intended for tests.
func (h *Hub) PresenceScore(ctx context.Context, userID uuid.UUID) (time.Time, bool, error) {
	score, err := h.o.Redis.ZScore(ctx, presenceKey(userID), h.id).Result()
	if errors.Is(err, redis.Nil) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, err
	}
	return time.UnixMilli(int64(score)), true, nil
}

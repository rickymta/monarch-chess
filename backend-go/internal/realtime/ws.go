package realtime

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/principal"
)

const (
	writeTimeout = 10 * time.Second
	subscribeTTL = 5 * time.Second
)

// conn is one WebSocket connection. Producers only enqueue and kick; the
// single writer goroutine in serve owns all writes.
type conn struct {
	id        uuid.UUID // the connection_id sent in hello
	userID    uuid.UUID
	sessionID uuid.UUID
	scope     principal.Scope
	send      chan []byte
	topics    map[string]struct{} // guarded by Hub.mu
	playing   map[string]struct{} // topics held as a player (join_topic); guarded by Hub.mu
	watched   map[string]struct{} // topics held as a spectator (watch_conn); guarded by Hub.mu

	kickOnce sync.Once
	kicked   chan struct{}
	code     websocket.StatusCode
	reason   string
}

func newConn(userID, sessionID uuid.UUID, scope principal.Scope, buf int) *conn {
	id, _ := uuid.NewV7()
	return &conn{
		id: id, userID: userID, sessionID: sessionID, scope: scope, send: make(chan []byte, buf),
		topics: map[string]struct{}{}, playing: map[string]struct{}{}, watched: map[string]struct{}{},
		kicked: make(chan struct{}),
	}
}

// guest reports whether the connection was opened with a guest ticket.
func (c *conn) guest() bool { return c.userID == uuid.Nil }

// kick asks the writer to close the connection with code; first call wins.
func (c *conn) kick(code websocket.StatusCode, reason string) {
	c.kickOnce.Do(func() {
		c.code, c.reason = code, reason
		close(c.kicked)
	})
}

// enqueue never blocks: a full queue closes the connection with 1013.
func (c *conn) enqueue(b []byte) {
	select {
	case c.send <- b:
	default:
		c.kick(websocket.StatusTryAgainLater, "try again later")
	}
}

func (h *Hub) originAllowed(r *http.Request) bool {
	o := r.Header.Get("Origin")
	return o == "" || slices.Contains(h.o.AllowedOrigins, o)
}

// ServeHTTP upgrades GET /ws?ticket=... to a server-push WebSocket.
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	select {
	case <-h.done:
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
		return
	default:
	}
	if !h.originAllowed(r) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	userID, sessionID, scope, err := h.o.Tickets.Redeem(r.Context(), r.URL.Query().Get("ticket"))
	if errors.Is(err, ErrBadTicket) {
		http.Error(w, "invalid ticket", http.StatusUnauthorized)
		return
	}
	if err != nil {
		h.o.Log.Error("realtime: redeem ticket", "err", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if (userID == uuid.Nil) != (sessionID == uuid.Nil) {
		http.Error(w, "invalid ticket", http.StatusUnauthorized) // half a guest ticket
		return
	}
	if userID != uuid.Nil { // guests have no session or account to check
		active, err := h.o.Users.SessionActive(r.Context(), sessionID, scope)
		if err != nil {
			h.o.Log.Error("realtime: session lookup", "err", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		if !active {
			http.Error(w, "invalid ticket", http.StatusUnauthorized)
			return
		}
		banned, err := h.o.Users.IsBanned(r.Context(), userID)
		if err != nil {
			h.o.Log.Error("realtime: ban lookup", "err", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		if banned {
			http.Error(w, "account banned", http.StatusForbidden)
			return
		}
	}

	// Origin was checked above, so the library's own host check is disabled.
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return // Accept already replied
	}
	h.serve(r.Context(), ws, userID, sessionID, scope)
}

func (h *Hub) serve(reqCtx context.Context, ws *websocket.Conn, userID, sessionID uuid.UUID, scope principal.Scope) {
	ctx, cancel := context.WithCancel(context.WithoutCancel(reqCtx))
	defer cancel()
	c := newConn(userID, sessionID, scope, h.o.SendBuffer)

	hello, err := protojson.Marshal(&monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_Hello{
		Hello: &monarchv1.Hello{ConnectionId: c.id.String(), ServerTime: timestamppb.Now(), Guest: c.guest()},
	}})
	if err != nil {
		_ = ws.Close(websocket.StatusInternalError, "internal error")
		return
	}
	c.send <- hello // first in the queue, so it is always the first message

	ready, err := h.register(ctx, c)
	if errors.Is(err, errShuttingDown) {
		_ = ws.Close(websocket.StatusGoingAway, "server shutting down")
		return
	}
	if err != nil {
		_ = ws.Close(websocket.StatusInternalError, "internal error")
		return
	}
	defer h.wg.Done()
	defer h.unregister(c)

	// The connection is visible to join_topic now, so a join that lands while
	// the lookup runs is applied; the lookup result is added idempotently.
	if h.o.Topics != nil && !c.guest() {
		extra, err := h.o.Topics.UserTopics(ctx, userID, scope)
		if err != nil {
			h.o.Log.Error("realtime: user topics", "err", err)
			_ = ws.Close(websocket.StatusInternalError, "internal error")
			return
		}
		more, err := h.addConnTopics(ctx, c, extra)
		if errors.Is(err, errShuttingDown) {
			_ = ws.Close(websocket.StatusGoingAway, "server shutting down")
			return
		}
		if err != nil {
			h.o.Log.Error("realtime: subscribe user topics", "err", err)
			_ = ws.Close(websocket.StatusInternalError, "internal error")
			return
		}
		ready = append(ready, more...)
	}

	// Do not release the hello until Redis confirmed the subscriptions, so an
	// event published after the client saw hello is never missed.
	timeout := time.NewTimer(subscribeTTL)
	defer timeout.Stop()
	for _, ch := range ready {
		select {
		case <-ch:
		case <-timeout.C:
			_ = ws.Close(websocket.StatusTryAgainLater, "try again later")
			return
		case <-h.done:
			_ = ws.Close(websocket.StatusGoingAway, "server shutting down")
			return
		}
	}

	// Reader: clients never send; any data frame ends the connection.
	go func() {
		if _, _, err := ws.Read(ctx); err != nil {
			cancel()
			return
		}
		c.kick(websocket.StatusPolicyViolation, "client messages are not accepted")
	}()

	ping := time.NewTicker(h.o.PingInterval)
	defer ping.Stop()
	for {
		select { // a pending kick wins over queued messages
		case <-c.kicked:
			_ = ws.Close(c.code, c.reason)
			return
		default:
		}
		select {
		case <-c.kicked:
			_ = ws.Close(c.code, c.reason)
			return
		case <-ctx.Done():
			ws.CloseNow()
			return
		case <-h.done:
			_ = ws.Close(websocket.StatusGoingAway, "server shutting down")
			return
		case msg := <-c.send:
			wctx, wcancel := context.WithTimeout(ctx, writeTimeout)
			err := ws.Write(wctx, websocket.MessageText, msg)
			wcancel()
			if err != nil {
				ws.CloseNow()
				return
			}
		case <-ping.C:
			pctx, pcancel := context.WithTimeout(ctx, writeTimeout)
			err := ws.Ping(pctx)
			pcancel()
			if err != nil {
				ws.CloseNow()
				return
			}
		}
	}
}

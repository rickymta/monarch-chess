//go:build smoke

package smoke

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/coder/websocket"
	"google.golang.org/protobuf/encoding/protojson"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
)

// openSocket issues a ticket with the given client options (bearer for a user,
// none for a guest), dials /ws, reads hello and streams the later events.
func openSocket(t *testing.T, ctx context.Context, hc *http.Client, opts ...connect.ClientOption) (string, <-chan *monarchv1.ServerEvent) {
	t.Helper()
	tk, err := monarchv1connect.NewRealtimeServiceClient(hc, *base, opts...).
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
	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("ws read hello: %v", err)
	}
	var hello monarchv1.ServerEvent
	if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(data, &hello); err != nil || hello.GetHello().GetConnectionId() == "" {
		t.Fatalf("first frame is not hello: %s (%v)", data, err)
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

func wantCode(t *testing.T, what string, err error, want connect.Code) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: succeeded, want %v", what, want)
	}
	if got := connect.CodeOf(err); got != want {
		t.Fatalf("%s: code = %v (%v), want %v", what, got, err, want)
	}
}

func hasMessage(msgs []*monarchv1.ChatMessage, id string) bool {
	for _, m := range msgs {
		if m.Id == id {
			return true
		}
	}
	return false
}

// TestSmokeChat covers lobby and game chat: guest read-only access, filtering,
// realtime fan-out, reporting a message and (with -admin-email/-admin-password)
// moderation: mute, delete, unmute and the audit trail.
// Note: register is limited to 5/hour per IP and this test registers 2
// accounts; clear the dev Redis `rl:*` keys to re-run sooner. Each user keeps
// SendMessage calls under the chat-send limit (5 per 10 s).
func TestSmokeChat(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 15 * time.Second}

	a := newAccount(t, ctx, hc, "ChA")
	b := newAccount(t, ctx, hc, "ChB")
	chatA := monarchv1connect.NewChatServiceClient(hc, *base, bearer(a.session))
	chatB := monarchv1connect.NewChatServiceClient(hc, *base, bearer(b.session))
	chatG := monarchv1connect.NewChatServiceClient(hc, *base)

	connA, evA := openSocket(t, ctx, hc, bearer(a.session))
	connB, evB := openSocket(t, ctx, hc, bearer(b.session))
	connG, evG := openSocket(t, ctx, hc)

	subscribe := func(c monarchv1connect.ChatServiceClient, who, conn, channel string) {
		t.Helper()
		if _, err := c.SubscribeChannel(ctx, connect.NewRequest(&monarchv1.SubscribeChannelRequest{ConnectionId: conn, Channel: channel})); err != nil {
			t.Fatalf("SubscribeChannel %s %s: %v", who, channel, err)
		}
	}
	subscribe(chatA, "A", connA, "global")
	subscribe(chatB, "B", connB, "global")
	subscribe(chatG, "guest", connG, "global")
	time.Sleep(500 * time.Millisecond) // hub applies watches asynchronously

	// 2. Guest can read global but not write.
	if _, err := chatG.ListMessages(ctx, connect.NewRequest(&monarchv1.ListMessagesRequest{Channel: "global"})); err != nil {
		t.Fatalf("guest ListMessages(global): %v", err)
	}
	_, err := chatG.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: "global", Body: "hi"}))
	wantCode(t, "guest SendMessage(global)", err, connect.CodeUnauthenticated)

	// 3. A sends to global: whitespace normalised, banned word masked.
	sent, err := chatA.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: "global", Body: "  Xin chào   sảnh vcl  "}))
	if err != nil {
		t.Fatalf("A SendMessage(global): %v", err)
	}
	msg := sent.Msg.Message
	if msg.Body != "Xin chào sảnh ***" {
		t.Fatalf("stored body = %q, want %q", msg.Body, "Xin chào sảnh ***")
	}
	if msg.Sender.GetId() != a.id {
		t.Fatalf("sender id = %q, want %q", msg.Sender.GetId(), a.id)
	}
	globalID := msg.Id
	isPosted := func(id string) func(*monarchv1.ServerEvent) bool {
		return func(e *monarchv1.ServerEvent) bool { return e.GetChatMessagePosted().GetMessage().GetId() == id }
	}
	waitEvent(t, evG, 5*time.Second, "chat_message_posted for guest (global)", isPosted(globalID))
	waitEvent(t, evB, 5*time.Second, "chat_message_posted for B (global)", isPosted(globalID))
	lb, err := chatB.ListMessages(ctx, connect.NewRequest(&monarchv1.ListMessagesRequest{Channel: "global"}))
	if err != nil {
		t.Fatalf("B ListMessages(global): %v", err)
	}
	if !hasMessage(lb.Msg.Messages, globalID) {
		t.Fatalf("B ListMessages(global) lacks message %s", globalID)
	}

	// 4. Blank body is rejected.
	_, err = chatA.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: "global", Body: "   "}))
	wantCode(t, "A SendMessage(blank)", err, connect.CodeInvalidArgument)

	// 5. Game chat.
	gameA := monarchv1connect.NewGameServiceClient(hc, *base, bearer(a.session))
	gameB := monarchv1connect.NewGameServiceClient(hc, *base, bearer(b.session))
	created, err := gameA.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 600, IncrementSeconds: 5},
		Rated:       false,
	}))
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}
	if _, err := gameB.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: created.Msg.Game.Code})); err != nil {
		t.Fatalf("JoinRoom: %v", err)
	}
	gameCh := "game:" + created.Msg.Game.Id
	subscribe(chatA, "A", connA, gameCh)
	subscribe(chatB, "B", connB, gameCh)
	subscribe(chatG, "guest", connG, gameCh)
	time.Sleep(500 * time.Millisecond)

	gsent, err := chatB.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: gameCh, Body: "Chúc ván hay"}))
	if err != nil {
		t.Fatalf("B SendMessage(%s): %v", gameCh, err)
	}
	gameMsgID := gsent.Msg.Message.Id
	waitEvent(t, evA, 5*time.Second, "chat_message_posted for A (game)", isPosted(gameMsgID))
	waitEvent(t, evG, 5*time.Second, "chat_message_posted for guest (game)", isPosted(gameMsgID))
	_, err = chatG.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: gameCh, Body: "hi"}))
	wantCode(t, "guest SendMessage(game)", err, connect.CodeUnauthenticated)
	lg, err := chatA.ListMessages(ctx, connect.NewRequest(&monarchv1.ListMessagesRequest{Channel: gameCh}))
	if err != nil {
		t.Fatalf("A ListMessages(%s): %v", gameCh, err)
	}
	if !hasMessage(lg.Msg.Messages, gameMsgID) {
		t.Fatalf("A ListMessages(%s) lacks message %s", gameCh, gameMsgID)
	}

	// 6. B reports A's global message.
	rep, err := monarchv1connect.NewReportServiceClient(hc, *base, bearer(b.session)).
		ReportPlayer(ctx, connect.NewRequest(&monarchv1.ReportPlayerRequest{
			UserId: a.id, ChatMessageId: globalID, Reason: monarchv1.ReportReason_REPORT_REASON_ABUSE,
		}))
	if err != nil {
		t.Fatalf("ReportPlayer(chat message): %v", err)
	}
	if rep.Msg.ReportId == "" {
		t.Fatal("ReportPlayer returned empty report_id")
	}

	// 7. Moderation (needs an admin account).
	if *adminEmail == "" || *adminPassword == "" {
		t.Log("-admin-email/-admin-password not set: skipping chat moderation checks")
		return
	}
	login, err := loginAdmin(ctx, hc, *adminEmail, *adminPassword)
	if err != nil {
		t.Fatalf("admin Login: %v", err)
	}
	adm := monarchv1connect.NewAdminChatServiceClient(hc, *base, bearer(login.Msg.SessionToken))

	if _, err := adm.MuteUser(ctx, connect.NewRequest(&monarchv1.MuteUserRequest{UserId: a.id, Minutes: 1, Reason: "smoke"})); err != nil {
		t.Fatalf("MuteUser: %v", err)
	}
	_, err = chatA.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: "global", Body: "bị cấm rồi"}))
	wantCode(t, "muted A SendMessage(global)", err, connect.CodePermissionDenied)

	lm, err := adm.ListChatMessages(ctx, connect.NewRequest(&monarchv1.ListChatMessagesRequest{
		Page: &monarchv1.PageRequest{Page: 1, PageSize: 20}, Channel: "global", UserId: a.id,
	}))
	if err != nil {
		t.Fatalf("ListChatMessages: %v", err)
	}
	if len(lm.Msg.Messages) == 0 {
		t.Fatal("ListChatMessages(global, A) returned no messages")
	}
	for _, m := range lm.Msg.Messages {
		if m.SenderMutedUntil == nil {
			t.Fatalf("ListChatMessages: message %s has no sender_muted_until while A is muted", m.Message.GetId())
		}
	}

	if _, err := adm.DeleteChatMessage(ctx, connect.NewRequest(&monarchv1.DeleteChatMessageRequest{MessageId: globalID, Reason: "smoke"})); err != nil {
		t.Fatalf("DeleteChatMessage: %v", err)
	}
	waitEvent(t, evG, 5*time.Second, "chat_message_deleted for guest", func(e *monarchv1.ServerEvent) bool {
		return e.GetChatMessageDeleted().GetMessageId() == globalID
	})
	_, err = adm.DeleteChatMessage(ctx, connect.NewRequest(&monarchv1.DeleteChatMessageRequest{MessageId: globalID, Reason: "smoke"}))
	wantCode(t, "second DeleteChatMessage", err, connect.CodeFailedPrecondition)

	if _, err := adm.UnmuteUser(ctx, connect.NewRequest(&monarchv1.UnmuteUserRequest{UserId: a.id, Reason: "smoke"})); err != nil {
		t.Fatalf("UnmuteUser: %v", err)
	}
	if _, err := chatA.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: "global", Body: "Hết bị cấm"})); err != nil {
		t.Fatalf("A SendMessage after unmute: %v", err)
	}

	audit := monarchv1connect.NewAdminAuditServiceClient(hc, *base, bearer(login.Msg.SessionToken))
	for _, action := range []string{"chat.mute", "chat.unmute", "chat.delete_message"} {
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

package chat_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chat"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func TestSendGlobal(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	m := mustSend(t, a, "global", "  xin  chào\n bạn ")
	if m.Body != "xin chào bạn" || m.Channel != "global" || m.Sender.GetId() != a.ID.String() || m.Sender.GetDisplayName() != "Alice" || m.CreatedAt == nil {
		t.Fatalf("message = %+v", m)
	}
	if m.SenderCosmetics == nil {
		t.Fatal("sender cosmetics missing")
	}
	got, err := list(a.Chat, "global", "", 0)
	if err != nil || len(got) != 1 || got[0].Id != m.Id {
		t.Fatalf("history = %v, %v", got, err)
	}
}

func TestSendValidation(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	for _, body := range []string{"", "   ", "\n\t\n"} {
		_, err := send(a, "global", body)
		wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgChatEmpty)
	}
	_, err := send(a, "global", strings.Repeat("a", 201))
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgChatTooLong)
	mustSend(t, a, "global", strings.Repeat("ế", 200))
	for _, ch := range []string{"lobby", "game:xyz", "game:" + strings.ToUpper(newID()), "game:", "Global", "global "} {
		_, err := send(a, ch, "hi")
		wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	if n := countRows(t, api, `SELECT count(*) FROM chat_messages`); n != 1 {
		t.Fatalf("rows = %d", n)
	}
}

func countRows(t *testing.T, api *testenv.API, q string, args ...any) int {
	t.Helper()
	var n int
	if err := api.Env.Pool.QueryRow(ctx, q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestSendRequiresLogin(t *testing.T) {
	api := start(t)
	g := api.Guest()
	_, err := g.Chat.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: "global", Body: "hi"}))
	wantErr(t, err, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	// guests can read the lobby
	a := api.NewPlayer(t, "Alice")
	mustSend(t, a, "global", "hello")
	got, err := list(g.Chat, "global", "", 0)
	if err != nil || len(got) != 1 {
		t.Fatalf("guest history = %v, %v", got, err)
	}
}

func TestBannedWordsMaskedInStoredBody(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	m := mustSend(t, a, "global", "ĐM thằng này, fuck off; classic")
	if m.Body != "** thằng này, **** off; classic" {
		t.Fatalf("body = %q", m.Body)
	}
	var stored string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT body FROM chat_messages WHERE id = $1`, m.Id).Scan(&stored); err != nil || stored != m.Body {
		t.Fatalf("stored = %q, %v", stored, err)
	}
	// the list is configurable through the setting
	api.Env.Pool.Exec(ctx, `INSERT INTO settings(key, value, updated_at) VALUES ('chat_banned_words', '["cờ"]', now())`)
	api.App.Settings.Invalidate()
	m = mustSend(t, a, "global", "ván cờ, fuck")
	if m.Body != "ván **, fuck" {
		t.Fatalf("body = %q", m.Body)
	}
}

func TestGameChatPermissions(t *testing.T) {
	api := start(t)
	a, b := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob")
	c := api.NewPlayer(t, "Carol")
	ch := gameChannel(startGame(t, a, b))

	mustSend(t, a, ch, "chào")
	mustSend(t, b, ch, "chào lại")
	_, err := send(c, ch, "xen vào")
	wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	_, err = send(a, gameChannel(newID()), "hi")
	wantErr(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)

	// spectators (player and guest) can read while it is active
	for name, cl := range map[string]lister{"player": c.Chat, "guest": api.Guest().Chat} {
		got, err := list(cl, ch, "", 0)
		if err != nil || join(bodies(got)) != "chào|chào lại" {
			t.Fatalf("%s history = %v, %v", name, bodies(got), err)
		}
	}
}

func TestGameChatAfterGameEnds(t *testing.T) {
	api := start(t)
	a, b := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob")
	c := api.NewPlayer(t, "Carol")
	gid := startGame(t, a, b)
	ch := gameChannel(gid)
	mustSend(t, a, ch, "gl")

	setStatus(t, api, gid, "finished", 9*time.Minute)
	mustSend(t, b, ch, "gg")
	if _, err := send(c, ch, "x"); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("outsider err = %v", err)
	}
	// spectators lose read access once the game is over; players keep it
	_, err := list(c.Chat, ch, "", 0)
	wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	_, err = list(api.Guest().Chat, ch, "", 0)
	wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	got, err := list(a.Chat, ch, "", 0)
	if err != nil || len(got) != 2 {
		t.Fatalf("player history = %v, %v", got, err)
	}

	setStatus(t, api, gid, "aborted", 11*time.Minute)
	_, err = send(a, ch, "late")
	wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	if got, err := list(b.Chat, ch, "", 0); err != nil || len(got) != 2 {
		t.Fatalf("player history after window = %v, %v", got, err)
	}
	setStatus(t, api, gid, "aborted", 2*time.Minute)
	mustSend(t, a, ch, "aborted gg")
}

func TestWaitingRoomChatDenied(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	g, err := a.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	_, err = send(a, gameChannel(g.Msg.Game.Id), "anyone?")
	wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	other := api.NewPlayer(t, "Bob")
	_, err = list(other.Chat, gameChannel(g.Msg.Game.Id), "", 0)
	wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
}

func TestHistoryOrderLimitAndPaging(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	var ids []string
	for i := 1; i <= 7; i++ {
		ids = append(ids, mustSend(t, a, "global", fmt.Sprintf("m%d", i)).Id)
		time.Sleep(2 * time.Millisecond)
	}
	got, _ := list(a.Chat, "global", "", 3)
	if join(bodies(got)) != "m5|m6|m7" {
		t.Fatalf("newest 3 = %v", bodies(got))
	}
	got, _ = list(a.Chat, "global", got[0].Id, 3)
	if join(bodies(got)) != "m2|m3|m4" {
		t.Fatalf("page 2 = %v", bodies(got))
	}
	got, _ = list(a.Chat, "global", got[0].Id, 3)
	if join(bodies(got)) != "m1" {
		t.Fatalf("page 3 = %v", bodies(got))
	}
	got, _ = list(a.Chat, "global", ids[0], 0)
	if len(got) != 0 {
		t.Fatalf("before the oldest = %v", bodies(got))
	}
	got, _ = list(a.Chat, "global", "", 0)
	if len(got) != 7 {
		t.Fatalf("default limit = %d messages", len(got))
	}
	for i := 0; i < 55; i++ {
		mustSend2(t, api, "global", fmt.Sprintf("bulk%d", i))
	}
	if got, _ = list(a.Chat, "global", "", 0); len(got) != 50 {
		t.Fatalf("default limit = %d, want 50", len(got))
	}
	if got, _ = list(a.Chat, "global", "", 100); len(got) != 62 {
		t.Fatalf("limit 100 = %d, want 62", len(got))
	}
	_, err := a.Chat.ListMessages(ctx, connect.NewRequest(&monarchv1.ListMessagesRequest{Channel: "global", Limit: 101}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("limit 101 err = %v", err)
	}
	_, err = list(a.Chat, "nope", "", 0)
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)
}

// mustSend2 inserts straight into the table to avoid the send rate limit logic
// of bulk tests (the limiter is off by default, but this keeps them fast).
func mustSend2(t *testing.T, api *testenv.API, channel, body string) {
	t.Helper()
	var uid string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT id FROM users LIMIT 1`).Scan(&uid); err != nil {
		t.Fatal(err)
	}
	if _, err := api.Env.Pool.Exec(ctx, `INSERT INTO chat_messages(id, channel, user_id, body, created_at) VALUES (gen_random_uuid(), $1, $2, $3, now())`, channel, uid, body); err != nil {
		t.Fatal(err)
	}
}

func TestDeletedAccountSender(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bob")
	mustSend(t, a, "global", "from alice")
	mustSend(t, b, "global", "from bob")
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE users SET deleted_at = now() WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	got, err := list(b.Chat, "global", "", 0)
	if err != nil || len(got) != 2 {
		t.Fatalf("history = %v, %v", got, err)
	}
	s := got[0].Sender
	if s.DisplayName != "Tài khoản đã xoá" || !s.Deleted {
		t.Fatalf("deleted sender = %+v", s)
	}
	if got[0].SenderCosmetics.GetChatFrame() != "" || got[0].SenderCosmetics.GetNameplate() != "" {
		t.Fatalf("deleted sender cosmetics = %+v", got[0].SenderCosmetics)
	}
	if got[1].Sender.DisplayName != "Bob" {
		t.Fatalf("live sender = %+v", got[1].Sender)
	}
}

func TestBannedOrDeletedUserCannotSend(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE users SET banned_until = now() + interval '1 day' WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	// the auth interceptor refuses first; either way nothing is stored
	if _, err := send(a, "global", "hi"); err == nil {
		t.Fatal("banned user sent a message")
	}
	if n := countRows(t, api, `SELECT count(*) FROM chat_messages`); n != 0 {
		t.Fatalf("rows = %d", n)
	}
}

func TestCosmeticsResolution(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	api.Env.Pool.Exec(ctx, `INSERT INTO catalog_items(id, kind, name, price, sort_order, is_default) VALUES
		('frame-default','chat_frame','Mặc định',0,1,true), ('frame-gold','chat_frame','Vàng',0,2,false),
		('plate-default','nameplate','Mặc định',0,1,true)`)
	m := mustSend(t, a, "global", "one")
	if m.SenderCosmetics.ChatFrame != "frame-default" || m.SenderCosmetics.Nameplate != "plate-default" {
		t.Fatalf("defaults = %+v", m.SenderCosmetics)
	}
	if _, err := api.Env.Pool.Exec(ctx, `INSERT INTO item_grants(id, user_id, item_id, source, ref, price, granted_at) VALUES (gen_random_uuid(), $1, 'frame-gold', 'reward', 'test', 0, now())`, a.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{ChatFrame: "frame-gold"}})); err != nil {
		t.Fatal(err)
	}
	m = mustSend(t, a, "global", "two")
	if m.SenderCosmetics.ChatFrame != "frame-gold" || m.SenderCosmetics.Nameplate != "plate-default" {
		t.Fatalf("equipped = %+v", m.SenderCosmetics)
	}
	got, _ := list(a.Chat, "global", "", 0)
	// history shows what the sender wears now, not what they wore then
	if got[0].SenderCosmetics.ChatFrame != "frame-gold" || got[1].SenderCosmetics.ChatFrame != "frame-gold" {
		t.Fatalf("history cosmetics = %v / %v", got[0].SenderCosmetics, got[1].SenderCosmetics)
	}
}

func TestMuteBlocksSend(t *testing.T) {
	clock := testenv.NewClock(time.Date(2026, 1, 2, 3, 0, 0, 0, time.UTC))
	api := start(t, testenv.WithClock(clock.Now))
	a := api.NewPlayer(t, "Alice")
	m := mod(t, api, "Mod")
	mustSend(t, a, "global", "before")
	res, err := m.Staff.Chat.MuteUser(ctx, connect.NewRequest(&monarchv1.MuteUserRequest{UserId: a.ID.String(), Minutes: 30, Reason: "spam"}))
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.MutedUntil.AsTime(); !got.Equal(clock.Now().Add(30 * time.Minute)) {
		t.Fatalf("muted_until = %v", got)
	}
	_, err = send(a, "global", "still here")
	// 03:30 UTC is 10:30 in Vietnam
	wantErr(t, err, connect.CodePermissionDenied, "Bạn đang bị cấm chat đến 10:30 02/01/2026.")
	// the mute also blocks game chat
	b := api.NewPlayer(t, "Bob")
	ch := gameChannel(startGame(t, a, b))
	_, err = send(a, ch, "still here")
	wantErr(t, err, connect.CodePermissionDenied, "Bạn đang bị cấm chat đến 10:30 02/01/2026.")
	// reading is unaffected
	if got, err := list(a.Chat, "global", "", 0); err != nil || len(got) != 1 {
		t.Fatalf("muted user history = %v, %v", got, err)
	}
	clock.Advance(31 * time.Minute)
	mustSend(t, a, "global", "back")

	// unmute lifts an active mute at once
	if _, err := m.Staff.Chat.MuteUser(ctx, connect.NewRequest(&monarchv1.MuteUserRequest{UserId: a.ID.String(), Minutes: 60, Reason: "again"})); err != nil {
		t.Fatal(err)
	}
	if _, err := send(a, "global", "x"); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("err = %v", err)
	}
	if _, err := m.Staff.Chat.UnmuteUser(ctx, connect.NewRequest(&monarchv1.UnmuteUserRequest{UserId: a.ID.String(), Reason: "sorry"})); err != nil {
		t.Fatal(err)
	}
	mustSend(t, a, "global", "free")
}

func TestSendRateLimit(t *testing.T) {
	api := start(t, testenv.WithRateLimit())
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bob")
	// 5 messages per 10 seconds; a fixed window may roll over mid-test.
	limited := 0
	for i := 1; i <= 12; i++ {
		_, err := send(a, "global", fmt.Sprintf("m%d", i))
		if connect.CodeOf(err) == connect.CodeResourceExhausted {
			limited = i
			break
		}
		if err != nil {
			t.Fatalf("message %d: %v", i, err)
		}
	}
	if limited < 2 {
		t.Fatalf("first rate-limited message = %d, want one in 2..12", limited)
	}
	// the limit is per user
	if _, err := send(b, "global", "hi"); err != nil {
		t.Fatalf("other user: %v", err)
	}
}

func TestListRateLimit(t *testing.T) {
	api := start(t, testenv.WithRateLimit())
	g := api.Guest()
	// The limit is 60 a minute. A fixed window may roll over mid-test, so allow
	// a second window before giving up.
	limited := 0
	for i := 1; i <= 125; i++ {
		_, err := list(g.Chat, "global", "", 1)
		if connect.CodeOf(err) == connect.CodeResourceExhausted {
			limited = i
			break
		}
		if err != nil {
			t.Fatalf("call %d: %v", i, err)
		}
	}
	if limited < 2 || limited > 125 {
		t.Fatalf("first rate-limited call = %d, want one in 2..125", limited)
	}
}

func subscribe(p interface {
	SubscribeChannel(context.Context, *connect.Request[monarchv1.SubscribeChannelRequest]) (*connect.Response[monarchv1.SubscribeChannelResponse], error)
}, conn, channel string) error {
	_, err := p.SubscribeChannel(ctx, connect.NewRequest(&monarchv1.SubscribeChannelRequest{ConnectionId: conn, Channel: channel}))
	return err
}

func isPosted(e *monarchv1.ServerEvent) bool { return e.GetChatMessagePosted() != nil }

func TestSubscribeReceivesMessages(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	guest := api.Guest()
	wsA, wsG := a.Dial(t), guest.Dial(t)
	if err := subscribe(a.Chat, wsA.ConnID, "global"); err != nil {
		t.Fatal(err)
	}
	if err := subscribe(guest.Chat, wsG.ConnID, "global"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond) // applied asynchronously by the hub
	m := mustSend(t, a, "global", "hello all")
	for name, ws := range map[string]*testenv.WS{"member": wsA, "guest": wsG} {
		ev := ws.WaitFor(t, isPosted)
		if ev.Topic != "chat:global" || ev.GetChatMessagePosted().Message.Id != m.Id || ev.GetChatMessagePosted().Message.Body != "hello all" {
			t.Fatalf("%s event = %+v", name, ev)
		}
	}
	if err := unsubscribeCh(a, wsA.ConnID, "global"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	mustSend(t, a, "global", "second")
	for _, ev := range wsA.Drain(500 * time.Millisecond) {
		if isPosted(ev) {
			t.Fatalf("event after unsubscribe: %+v", ev)
		}
	}
	if ev := wsG.WaitFor(t, isPosted); ev.GetChatMessagePosted().Message.Body != "second" {
		t.Fatalf("guest second event = %+v", ev)
	}
}

func unsubscribeCh(p *testenv.Player, conn, channel string) error {
	_, err := p.Chat.UnsubscribeChannel(ctx, connect.NewRequest(&monarchv1.UnsubscribeChannelRequest{ConnectionId: conn, Channel: channel}))
	return err
}

func TestSubscribePermissions(t *testing.T) {
	api := start(t)
	a, b, c := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob"), api.NewPlayer(t, "Carol")
	gid := startGame(t, a, b)
	ch := gameChannel(gid)
	guest := api.Guest()
	wsC, wsG, wsA := c.Dial(t), guest.Dial(t), a.Dial(t)

	if err := subscribe(c.Chat, "not-a-uuid", "global"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("bad connection id: %v", err)
	}
	if err := subscribe(c.Chat, wsC.ConnID, "bogus"); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("bad channel: %v", err)
	}
	if err := subscribe(c.Chat, wsC.ConnID, gameChannel(newID())); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("missing game: %v", err)
	}
	// a spectator may follow an active game, a guest too
	for _, tc := range []struct {
		ws *testenv.WS
		fn func() error
	}{
		{wsC, func() error { return subscribe(c.Chat, wsC.ConnID, ch) }},
		{wsG, func() error { return subscribe(guest.Chat, wsG.ConnID, ch) }},
		{wsA, func() error { return subscribe(a.Chat, wsA.ConnID, ch) }},
	} {
		if err := tc.fn(); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(300 * time.Millisecond)
	mustSend(t, a, ch, "move on")
	for _, ws := range []*testenv.WS{wsC, wsG, wsA} {
		ws.WaitFor(t, isPosted)
	}
	// once the game is over a spectator cannot subscribe any more
	setStatus(t, api, gid, "finished", time.Minute)
	if err := subscribe(c.Chat, wsC.ConnID, ch); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("finished game spectator: %v", err)
	}
	if err := subscribe(a.Chat, wsA.ConnID, ch); err != nil {
		t.Fatalf("player of a finished game: %v", err)
	}
	// unsubscribing always works
	if err := unsubscribeCh(c, wsC.ConnID, ch); err != nil {
		t.Fatal(err)
	}
}

func TestChatConstants(t *testing.T) {
	if chat.MaxBodyRunes != 200 || chat.AfterGameWindow != 10*time.Minute {
		t.Fatal("chat constants changed")
	}
}

func TestSpectatorsLoseGameChatWhenGameEnds(t *testing.T) {
	api := start(t)
	a, b, c := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob"), api.NewPlayer(t, "Carol")
	gid := startGame(t, a, b)
	ch := gameChannel(gid)
	wsA, wsB, wsC, wsG := a.Dial(t), b.Dial(t), c.Dial(t), api.Guest().Dial(t)
	for _, tc := range []struct {
		ws *testenv.WS
		cl interface {
			SubscribeChannel(context.Context, *connect.Request[monarchv1.SubscribeChannelRequest]) (*connect.Response[monarchv1.SubscribeChannelResponse], error)
		}
	}{{wsA, a.Chat}, {wsB, b.Chat}, {wsC, c.Chat}, {wsG, api.Guest().Chat}} {
		if err := subscribe(tc.cl, tc.ws.ConnID, ch); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(300 * time.Millisecond)
	mustSend(t, a, ch, "during")
	for _, ws := range []*testenv.WS{wsA, wsB, wsC, wsG} {
		ws.WaitFor(t, isPosted)
	}
	if _, err := a.Game.Abort(ctx, connect.NewRequest(&monarchv1.AbortRequest{GameId: gid})); err != nil {
		t.Fatal(err)
	}
	time.Sleep(700 * time.Millisecond) // the unwatch is applied asynchronously by the hubs
	// players may still say gg inside the window; spectators hear nothing
	mustSend(t, b, ch, "gg")
	wsA.WaitFor(t, isPosted)
	wsB.WaitFor(t, isPosted)
	for name, ws := range map[string]*testenv.WS{"spectator": wsC, "guest": wsG} {
		for _, ev := range ws.Drain(700 * time.Millisecond) {
			if isPosted(ev) {
				t.Fatalf("%s got chat after the game ended: %+v", name, ev)
			}
		}
	}
}

func TestInsertRefusesMutedSender(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	now := time.Now().UTC()
	if _, err := api.Env.Pool.Exec(ctx, `INSERT INTO chat_mutes(user_id, muted_until, created_at) VALUES ($1, $2, $3)`, a.ID, now.Add(time.Hour), now); err != nil {
		t.Fatal(err)
	}
	// the conditional insert is the last line of defence against a mute that
	// lands after the service checked
	_, err := api.Env.Queries.InsertChatMessage(ctx, store.InsertChatMessageParams{
		ID: pgUUID(uuid.New()), Channel: "global", UserID: pgUUID(a.ID), Body: "x", CreatedAt: pgTime(now),
	})
	if !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("insert while muted: %v", err)
	}
	if n := countRows(t, api, `SELECT count(*) FROM chat_messages`); n != 0 {
		t.Fatalf("rows = %d", n)
	}
}

func pgUUID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

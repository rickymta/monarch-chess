package chat_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func adminList(t *testing.T, p *testenv.Player, req *monarchv1.ListChatMessagesRequest) *monarchv1.ListChatMessagesResponse {
	t.Helper()
	res, err := p.Staff.Chat.ListChatMessages(ctx, connect.NewRequest(req))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func adminBodies(r *monarchv1.ListChatMessagesResponse) string {
	var out []string
	for _, m := range r.Messages {
		out = append(out, m.Message.Body)
	}
	return join(out)
}

func deleteMsg(p *testenv.Player, id, reason string) (*monarchv1.AdminChatMessage, error) {
	res, err := p.Staff.Chat.DeleteChatMessage(ctx, connect.NewRequest(&monarchv1.DeleteChatMessageRequest{MessageId: id, Reason: reason}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

func muteUser(p *testenv.Player, uid string, minutes uint32) error {
	_, err := p.Staff.Chat.MuteUser(ctx, connect.NewRequest(&monarchv1.MuteUserRequest{UserId: uid, Minutes: minutes, Reason: "test"}))
	return err
}

func unmuteUser(p *testenv.Player, uid string) error {
	_, err := p.Staff.Chat.UnmuteUser(ctx, connect.NewRequest(&monarchv1.UnmuteUserRequest{UserId: uid, Reason: "test"}))
	return err
}

func TestAdminChatRequiresStaff(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	_, err := a.Staff.Chat.ListChatMessages(ctx, connect.NewRequest(&monarchv1.ListChatMessagesRequest{}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player list err = %v", err)
	}
	if err := muteUser(a, a.ID.String(), 5); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player mute err = %v", err)
	}
	g := api.Guest()
	_, err = g.Staff.Chat.ListChatMessages(ctx, connect.NewRequest(&monarchv1.ListChatMessagesRequest{}))
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("guest list err = %v", err)
	}
}

func TestAdminListFilters(t *testing.T) {
	clock := testenv.NewClock(time.Now().UTC())
	api := start(t, testenv.WithClock(clock.Now))
	a, b, c := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob"), api.NewPlayer(t, "Carol")
	m := mod(t, api, "Mod")
	gid := startGame(t, a, b)
	ch := gameChannel(gid)
	send1 := func(p *testenv.Player, channel, body string) string {
		clock.Advance(time.Second)
		return mustSend(t, p, channel, body).Id
	}
	g1 := send1(a, "global", "g1")
	send1(b, "global", "g2")
	p1 := send1(a, ch, "p1")
	send1(c, "global", "g3")

	r := adminList(t, m, &monarchv1.ListChatMessagesRequest{})
	if adminBodies(r) != "g3|p1|g2|g1" || r.Page.Total != 4 {
		t.Fatalf("all = %s total %d", adminBodies(r), r.Page.Total)
	}
	if got := adminBodies(adminList(t, m, &monarchv1.ListChatMessagesRequest{Channel: "global"})); got != "g3|g2|g1" {
		t.Fatalf("global = %s", got)
	}
	if got := adminBodies(adminList(t, m, &monarchv1.ListChatMessagesRequest{Channel: "game"})); got != "p1" {
		t.Fatalf("game = %s", got)
	}
	if got := adminBodies(adminList(t, m, &monarchv1.ListChatMessagesRequest{Channel: ch})); got != "p1" {
		t.Fatalf("exact = %s", got)
	}
	if got := adminBodies(adminList(t, m, &monarchv1.ListChatMessagesRequest{Channel: gameChannel(newID())})); got != "" {
		t.Fatalf("other game = %s", got)
	}
	if got := adminBodies(adminList(t, m, &monarchv1.ListChatMessagesRequest{UserId: a.ID.String()})); got != "p1|g1" {
		t.Fatalf("by user = %s", got)
	}
	r = adminList(t, m, &monarchv1.ListChatMessagesRequest{Page: &monarchv1.PageRequest{Page: 2, PageSize: 3}})
	if adminBodies(r) != "g1" || r.Page.Total != 4 || r.Page.Page != 2 || r.Page.PageSize != 3 {
		t.Fatalf("page 2 = %s %+v", adminBodies(r), r.Page)
	}
	_, err := m.Staff.Chat.ListChatMessages(ctx, connect.NewRequest(&monarchv1.ListChatMessagesRequest{Channel: "bogus"}))
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)

	// deleted rows are hidden unless asked for, and carry who deleted them
	if _, err := deleteMsg(m, g1, "spam"); err != nil {
		t.Fatal(err)
	}
	if got := adminBodies(adminList(t, m, &monarchv1.ListChatMessagesRequest{})); got != "g3|p1|g2" {
		t.Fatalf("without deleted = %s", got)
	}
	r = adminList(t, m, &monarchv1.ListChatMessagesRequest{IncludeDeleted: true})
	if adminBodies(r) != "g3|p1|g2|g1" || r.Page.Total != 4 {
		t.Fatalf("with deleted = %s", adminBodies(r))
	}
	last := r.Messages[3]
	if last.DeletedAt == nil || last.DeletedBy.GetId() != m.ID.String() || r.Messages[0].DeletedAt != nil {
		t.Fatalf("deleted fields = %+v", last)
	}

	// muted senders are flagged
	if err := muteUser(m, a.ID.String(), 60); err != nil {
		t.Fatal(err)
	}
	r = adminList(t, m, &monarchv1.ListChatMessagesRequest{IncludeDeleted: true})
	for _, msg := range r.Messages {
		wantMuted := msg.Message.Sender.Id == a.ID.String()
		if (msg.SenderMutedUntil != nil) != wantMuted {
			t.Fatalf("%s muted_until = %v", msg.Message.Body, msg.SenderMutedUntil)
		}
	}
	_ = p1
}

func TestAdminListShowsRealNameOfDeletedSender(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	m := mod(t, api, "Mod")
	mustSend(t, a, "global", "hi")
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE users SET deleted_at = now() WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	r := adminList(t, m, &monarchv1.ListChatMessagesRequest{})
	s := r.Messages[0].Message.Sender
	if s.DisplayName != "Alice" || !s.Deleted {
		t.Fatalf("admin sender = %+v", s)
	}
}

func TestAdminDeleteMessage(t *testing.T) {
	api := start(t)
	a, b := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob")
	m := mod(t, api, "Mod")
	ws := b.Dial(t)
	if err := subscribe(b.Chat, ws.ConnID, "global"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	keep := mustSend(t, a, "global", "keep")
	bad := mustSend(t, a, "global", "bad one")
	ws.Drain(300 * time.Millisecond)

	res, err := deleteMsg(m, bad.Id, "toxic")
	if err != nil {
		t.Fatal(err)
	}
	if res.DeletedAt == nil || res.DeletedBy.GetId() != m.ID.String() || res.Message.Id != bad.Id {
		t.Fatalf("delete response = %+v", res)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetChatMessageDeleted() != nil })
	if d := ev.GetChatMessageDeleted(); d.Channel != "global" || d.MessageId != bad.Id || ev.Topic != "chat:global" {
		t.Fatalf("deleted event = %+v", ev)
	}
	got, _ := list(b.Chat, "global", "", 0)
	if len(got) != 1 || got[0].Id != keep.Id {
		t.Fatalf("history after delete = %v", bodies(got))
	}
	// a second delete is refused and writes no second audit row or event
	_, err = deleteMsg(m, bad.Id, "again")
	wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgChatAlreadyDeleted)
	_, err = deleteMsg(m, newID(), "x")
	wantErr(t, err, connect.CodeNotFound, apperr.MsgChatMessageNotFound)
	_, err = deleteMsg(a, keep.Id, "not staff")
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player delete err = %v", err)
	}
	var n int
	var action, target, reason string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT count(*), max(action), max(target_id), max(reason) FROM admin_audit_log WHERE action = 'chat.delete_message'`).Scan(&n, &action, &target, &reason); err != nil {
		t.Fatal(err)
	}
	if n != 1 || target != bad.Id || reason != "toxic" {
		t.Fatalf("audit rows = %d %s %s", n, target, reason)
	}
	var targetType string
	var before, after string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT target_type, before::text, after::text FROM admin_audit_log WHERE action = 'chat.delete_message'`).Scan(&targetType, &before, &after); err != nil {
		t.Fatal(err)
	}
	if targetType != "chat_message" || before == "" || after == "" {
		t.Fatalf("audit target_type=%s before=%s after=%s", targetType, before, after)
	}
}

func TestAdminDeleteGameMessageGoesToGameTopic(t *testing.T) {
	api := start(t)
	a, b := api.NewPlayer(t, "Alice"), api.NewPlayer(t, "Bob")
	m := mod(t, api, "Mod")
	ch := gameChannel(startGame(t, a, b))
	ws := b.Dial(t)
	if err := subscribe(b.Chat, ws.ConnID, ch); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	msg := mustSend(t, a, ch, "oops")
	if _, err := deleteMsg(m, msg.Id, "x"); err != nil {
		t.Fatal(err)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetChatMessageDeleted() != nil })
	if ev.Topic != "chat:"+ch || ev.GetChatMessageDeleted().Channel != ch {
		t.Fatalf("event = %+v", ev)
	}
}

func TestAdminMuteRankRules(t *testing.T) {
	api := start(t)
	player := api.NewPlayer(t, "Player")
	m1, m2 := mod(t, api, "Mod1"), mod(t, api, "Mod2")
	admin1 := api.NewPlayer(t, "Admin1")
	admin1.SetRole(t, "admin")
	admin2 := api.NewPlayer(t, "Admin2")
	admin2.SetRole(t, "admin")

	// not on yourself
	err := muteUser(m1, m1.ID.String(), 10)
	wantErr(t, err, connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	// a moderator cannot act on a peer or an admin
	wantErr(t, muteUser(m1, m2.ID.String(), 10), connect.CodePermissionDenied, apperr.MsgForbidden)
	wantErr(t, muteUser(m1, admin1.ID.String(), 10), connect.CodePermissionDenied, apperr.MsgForbidden)
	wantErr(t, unmuteUser(m1, admin1.ID.String()), connect.CodePermissionDenied, apperr.MsgForbidden)
	wantErr(t, muteUser(admin1, admin2.ID.String(), 10), connect.CodePermissionDenied, apperr.MsgForbidden)
	// an admin can mute a moderator; anyone staff can mute a player
	if err := muteUser(admin1, m1.ID.String(), 10); err != nil {
		t.Fatal(err)
	}
	if err := muteUser(m1, player.ID.String(), 10); err != nil {
		t.Fatal(err)
	}
	if err := unmuteUser(admin1, m1.ID.String()); err != nil {
		t.Fatal(err)
	}
	// missing / deleted targets
	wantErr(t, muteUser(m1, newID(), 10), connect.CodeNotFound, apperr.MsgPlayerNotFound)
	ghost := api.NewPlayer(t, "Ghost")
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE users SET deleted_at = now() WHERE id = $1`, ghost.ID); err != nil {
		t.Fatal(err)
	}
	wantErr(t, muteUser(m1, ghost.ID.String(), 10), connect.CodeFailedPrecondition, apperr.MsgTargetDeleted)
	// bounds come from request validation
	if err := muteUser(m1, player.ID.String(), 0); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("0 minutes err = %v", err)
	}
	if err := muteUser(m1, player.ID.String(), 43201); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("43201 minutes err = %v", err)
	}
}

func TestAdminMuteUnmuteAudit(t *testing.T) {
	api := start(t)
	a := api.NewPlayer(t, "Alice")
	m := mod(t, api, "Mod")
	wantErr(t, unmuteUser(m, a.ID.String()), connect.CodeFailedPrecondition, apperr.MsgChatNotMuted)
	if err := muteUser(m, a.ID.String(), 15); err != nil {
		t.Fatal(err)
	}
	// re-muting replaces the end time and is audited with the previous state
	if err := muteUser(m, a.ID.String(), 60); err != nil {
		t.Fatal(err)
	}
	var until time.Time
	if err := api.Env.Pool.QueryRow(ctx, `SELECT muted_until FROM chat_mutes WHERE user_id = $1`, a.ID).Scan(&until); err != nil {
		t.Fatal(err)
	}
	if d := time.Until(until); d < 59*time.Minute || d > 61*time.Minute {
		t.Fatalf("muted_until in %v", d)
	}
	if err := unmuteUser(m, a.ID.String()); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, api, `SELECT count(*) FROM chat_mutes`); n != 0 {
		t.Fatalf("mute rows = %d", n)
	}
	rows, err := api.Env.Pool.Query(ctx, `SELECT action, target_type, target_id, actor_id::text, before->>'muted_until' IS NULL, after->>'muted_until' IS NULL
		FROM admin_audit_log WHERE action LIKE 'chat.%' ORDER BY created_at, id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	type row struct {
		action, tt, target, actor string
		beforeNull, afterNull     bool
	}
	var got []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.action, &r.tt, &r.target, &r.actor, &r.beforeNull, &r.afterNull); err != nil {
			t.Fatal(err)
		}
		got = append(got, r)
	}
	want := []row{
		{"chat.mute", "user", a.ID.String(), m.ID.String(), true, false},
		{"chat.mute", "user", a.ID.String(), m.ID.String(), false, false},
		{"chat.unmute", "user", a.ID.String(), m.ID.String(), false, true},
	}
	if len(got) != len(want) {
		t.Fatalf("audit rows = %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("audit[%d] = %+v, want %+v", i, got[i], want[i])
		}
	}
}

package report_test

import (
	"context"
	"net/http/cookiejar"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func file(p *testenv.Player, user, game string, reason monarchv1.ReportReason, details string) (*monarchv1.ReportPlayerResponse, error) {
	res, err := p.Report.ReportPlayer(context.Background(), connect.NewRequest(&monarchv1.ReportPlayerRequest{
		UserId: user, GameId: game, Reason: reason, Details: details,
	}))
	if err != nil {
		return nil, err
	}
	return res.Msg, nil
}

func wantErr(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	ce, ok := err.(*connect.Error)
	if !ok {
		t.Fatalf("err = %v, want %v / %q", err, code, msg)
	}
	if ce.Code() != code || ce.Message() != msg {
		t.Fatalf("err = %v / %q, want %v / %q", ce.Code(), ce.Message(), code, msg)
	}
}

func TestReportPlayer(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	a := api.NewPlayer(t, "reporter")
	b := api.NewPlayer(t, "target")
	c := api.NewPlayer(t, "bystander")
	cheat := monarchv1.ReportReason_REPORT_REASON_CHEATING

	g, err := a.Game.CreateRoom(context.Background(), connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.Game.JoinRoom(context.Background(), connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	gid := g.Msg.Game.Id

	t.Run("success without game", func(t *testing.T) {
		res, err := file(a, b.ID.String(), "", cheat, strings.Repeat("ế", 1000))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := uuid.Parse(res.ReportId); err != nil {
			t.Fatalf("report id %q: %v", res.ReportId, err)
		}
	})
	t.Run("success with game", func(t *testing.T) {
		res, err := file(a, b.ID.String(), gid, monarchv1.ReportReason_REPORT_REASON_ABUSE, "")
		if err != nil || res.ReportId == "" {
			t.Fatalf("res=%v err=%v", res, err)
		}
		var status, reason string
		if err := api.Env.Pool.QueryRow(context.Background(),
			`SELECT status, reason FROM reports WHERE id = $1`, res.ReportId).Scan(&status, &reason); err != nil {
			t.Fatal(err)
		}
		if status != "open" || reason != "abuse" {
			t.Fatalf("status=%s reason=%s", status, reason)
		}
	})
	t.Run("self", func(t *testing.T) {
		_, err := file(a, a.ID.String(), "", cheat, "")
		wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgCannotReportSelf)
	})
	t.Run("target missing", func(t *testing.T) {
		_, err := file(a, uuid.NewString(), "", cheat, "")
		wantErr(t, err, connect.CodeNotFound, apperr.MsgPlayerNotFound)
	})
	t.Run("game missing", func(t *testing.T) {
		_, err := file(a, b.ID.String(), uuid.NewString(), cheat, "")
		wantErr(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
	})
	t.Run("target not in game", func(t *testing.T) {
		_, err := file(a, c.ID.String(), gid, cheat, "")
		wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgNotInGame)
	})
	t.Run("duplicate open report", func(t *testing.T) {
		_, err := file(a, b.ID.String(), "", cheat, "again")
		wantErr(t, err, connect.CodeAlreadyExists, apperr.MsgAlreadyReported)
		_, err = file(a, b.ID.String(), gid, cheat, "again")
		wantErr(t, err, connect.CodeAlreadyExists, apperr.MsgAlreadyReported)
	})
	t.Run("handled report allows a new one", func(t *testing.T) {
		if _, err := api.Env.Pool.Exec(context.Background(), `UPDATE reports SET status = 'dismissed' WHERE game_id IS NULL`); err != nil {
			t.Fatal(err)
		}
		if _, err := file(a, b.ID.String(), "", cheat, ""); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("details too long", func(t *testing.T) {
		_, err := file(c, b.ID.String(), "", cheat, strings.Repeat("x", 1001))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("err = %v, want InvalidArgument", err)
		}
	})
	t.Run("login required", func(t *testing.T) {
		anon := api.NewPlayer(t, "anon")
		anon.HTTP.Jar, _ = newJar()
		_, err := file(anon, b.ID.String(), "", cheat, "")
		wantErr(t, err, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	})
}

func TestReportRateLimit(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t), testenv.WithRateLimit())
	a := api.NewPlayer(t, "spammer")
	var last error
	for i := 0; i < 11; i++ {
		_, last = file(a, uuid.NewString(), "", monarchv1.ReportReason_REPORT_REASON_OTHER, "")
		if i < 10 && connect.CodeOf(last) == connect.CodeResourceExhausted {
			t.Fatalf("call %d already rate limited", i+1)
		}
	}
	if connect.CodeOf(last) != connect.CodeResourceExhausted {
		t.Fatalf("11th report err = %v, want ResourceExhausted", last)
	}
}

func newJar() (*cookiejar.Jar, error) { return cookiejar.New(nil) }

func TestReportDeletedTarget(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	a := api.NewPlayer(t, "reporter")
	b := api.NewPlayer(t, "target")
	if _, err := api.Env.Pool.Exec(context.Background(), `UPDATE users SET deleted_at = now() WHERE id = $1`, b.ID); err != nil {
		t.Fatal(err)
	}
	_, err := file(a, b.ID.String(), "", monarchv1.ReportReason_REPORT_REASON_CHEATING, "")
	wantErr(t, err, connect.CodeNotFound, apperr.MsgPlayerNotFound)
}

func fileChat(p *testenv.Player, user, msgID string) (*monarchv1.ReportPlayerResponse, error) {
	res, err := p.Report.ReportPlayer(context.Background(), connect.NewRequest(&monarchv1.ReportPlayerRequest{
		UserId: user, Reason: monarchv1.ReportReason_REPORT_REASON_ABUSE, ChatMessageId: msgID,
	}))
	if err != nil {
		return nil, err
	}
	return res.Msg, nil
}

func sendChat(t *testing.T, p *testenv.Player, channel, body string) string {
	t.Helper()
	res, err := p.Chat.SendMessage(context.Background(), connect.NewRequest(&monarchv1.SendMessageRequest{Channel: channel, Body: body}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Message.Id
}

func TestReportChatMessage(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	ctx := context.Background()
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bob")
	c := api.NewPlayer(t, "Carol")
	d := api.NewPlayer(t, "Dave")
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")

	msg := sendChat(t, b, "global", "you are bad")
	t.Run("stores the message and a snapshot", func(t *testing.T) {
		res, err := fileChat(a, b.ID.String(), msg)
		if err != nil {
			t.Fatal(err)
		}
		var id *string
		var body *string
		if err := api.Env.Pool.QueryRow(ctx, `SELECT chat_message_id::text, chat_body FROM reports WHERE id = $1`, res.ReportId).Scan(&id, &body); err != nil {
			t.Fatal(err)
		}
		if id == nil || *id != msg || body == nil || *body != "you are bad" {
			t.Fatalf("stored = %v %v", id, body)
		}
		// the snapshot outlives the message
		if _, err := api.Env.Pool.Exec(ctx, `DELETE FROM chat_messages WHERE id = $1`, msg); err != nil {
			t.Fatal(err)
		}
		list, err := mod.Staff.Report.ListReports(ctx, connect.NewRequest(&monarchv1.ListReportsRequest{}))
		if err != nil || len(list.Msg.Reports) != 1 {
			t.Fatalf("list = %v, %v", list, err)
		}
		if r := list.Msg.Reports[0]; r.ChatBody != "you are bad" || r.ChatMessageId != "" {
			t.Fatalf("admin report = %+v", r)
		}
	})
	msg = sendChat(t, b, "global", "second")
	t.Run("admin list returns both fields", func(t *testing.T) {
		if _, err := fileChat(c, b.ID.String(), msg); err != nil {
			t.Fatal(err)
		}
		list, err := mod.Staff.Report.ListReports(ctx, connect.NewRequest(&monarchv1.ListReportsRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, r := range list.Msg.Reports {
			if r.ChatMessageId == msg && r.ChatBody == "second" {
				found = true
			}
		}
		if !found {
			t.Fatalf("report with chat fields not listed: %v", list.Msg.Reports)
		}
	})
	t.Run("sender must be the reported user", func(t *testing.T) {
		_, err := fileChat(d, c.ID.String(), msg)
		wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgChatReportTarget)
	})
	t.Run("unknown or malformed message", func(t *testing.T) {
		_, err := fileChat(d, b.ID.String(), uuid.NewString())
		wantErr(t, err, connect.CodeNotFound, apperr.MsgChatMessageNotFound)
		_, err = fileChat(d, b.ID.String(), "nope")
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("staff-deleted message cannot be reported", func(t *testing.T) {
		gone := sendChat(t, b, "global", "gone")
		if _, err := mod.Staff.Chat.DeleteChatMessage(ctx, connect.NewRequest(&monarchv1.DeleteChatMessageRequest{MessageId: gone, Reason: "x"})); err != nil {
			t.Fatal(err)
		}
		_, err := fileChat(d, b.ID.String(), gone)
		wantErr(t, err, connect.CodeNotFound, apperr.MsgChatMessageNotFound)
	})
	t.Run("reporter must be able to read the channel", func(t *testing.T) {
		g, err := b.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
			TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE,
		}))
		if err != nil {
			t.Fatal(err)
		}
		joiner := api.NewPlayer(t, "Joiner")
		if _, err := joiner.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Msg.Game.Code})); err != nil {
			t.Fatal(err)
		}
		gid := g.Msg.Game.Id
		inGame := sendChat(t, b, "game:"+gid, "in game")
		// joiner is a player; d is a spectator of an active game: both can read it
		if _, err := fileChat(joiner, b.ID.String(), inGame); err != nil {
			t.Fatalf("player: %v", err)
		}
		if _, err := fileChat(d, b.ID.String(), inGame); err != nil {
			t.Fatalf("spectator of an active game: %v", err)
		}
		// once the game is over only players can read it
		if _, err := api.Env.Pool.Exec(ctx, `UPDATE games SET status = 'finished', ended_at = now() WHERE id = $1`, gid); err != nil {
			t.Fatal(err)
		}
		outsider := api.NewPlayer(t, "Outsider")
		_, err = fileChat(outsider, b.ID.String(), inGame)
		wantErr(t, err, connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	})
}

func TestReportChatMessageGameConsistency(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	ctx := context.Background()
	b := api.NewPlayer(t, "Bob")
	joiner := api.NewPlayer(t, "Joiner")
	spec := api.NewPlayer(t, "Spec")
	g, err := b.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := joiner.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	gid := g.Msg.Game.Id
	gameMsg := sendChat(t, b, "game:"+gid, "in game")
	globalMsg := sendChat(t, b, "global", "in lobby")
	file := func(p *testenv.Player, msg, game string) (*monarchv1.ReportPlayerResponse, error) {
		res, err := p.Report.ReportPlayer(ctx, connect.NewRequest(&monarchv1.ReportPlayerRequest{
			UserId: b.ID.String(), Reason: monarchv1.ReportReason_REPORT_REASON_ABUSE, ChatMessageId: msg, GameId: game,
		}))
		if err != nil {
			return nil, err
		}
		return res.Msg, nil
	}
	// a lobby message cannot carry a game; a game message cannot name another
	_, err = file(spec, globalMsg, gid)
	wantErr(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	_, err = file(spec, gameMsg, uuid.NewString())
	if err == nil {
		t.Fatal("mismatched game accepted")
	}
	// without game_id the game comes from the channel
	res, err := file(spec, gameMsg, "")
	if err != nil {
		t.Fatal(err)
	}
	var stored string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT game_id::text FROM reports WHERE id = $1`, res.ReportId).Scan(&stored); err != nil || stored != gid {
		t.Fatalf("game_id = %q, %v; want %s", stored, err, gid)
	}
	// an explicit matching game_id is fine
	if _, err := file(joiner, gameMsg, gid); err != nil {
		t.Fatal(err)
	}
}

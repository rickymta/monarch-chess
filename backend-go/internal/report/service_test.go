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

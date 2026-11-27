package chat_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/testenv"
)

var ctx = context.Background()

func start(t *testing.T, opts ...testenv.APIOption) *testenv.API {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	return testenv.StartAPI(t, testenv.New(t), opts...)
}

func wantErr(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	ce, ok := err.(*connect.Error)
	if !ok {
		t.Fatalf("err = %v, want %v / %q", err, code, msg)
	}
	if ce.Code() != code || (msg != "" && ce.Message() != msg) {
		t.Fatalf("err = %v / %q, want %v / %q", ce.Code(), ce.Message(), code, msg)
	}
}

func send(p *testenv.Player, channel, body string) (*monarchv1.ChatMessage, error) {
	res, err := p.Chat.SendMessage(ctx, connect.NewRequest(&monarchv1.SendMessageRequest{Channel: channel, Body: body}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

func mustSend(t *testing.T, p *testenv.Player, channel, body string) *monarchv1.ChatMessage {
	t.Helper()
	m, err := send(p, channel, body)
	if err != nil {
		t.Fatalf("send %q: %v", body, err)
	}
	return m
}

type lister interface {
	ListMessages(context.Context, *connect.Request[monarchv1.ListMessagesRequest]) (*connect.Response[monarchv1.ListMessagesResponse], error)
}

func list(c lister, channel, before string, limit uint32) ([]*monarchv1.ChatMessage, error) {
	res, err := c.ListMessages(ctx, connect.NewRequest(&monarchv1.ListMessagesRequest{Channel: channel, BeforeId: before, Limit: limit}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Messages, nil
}

func bodies(ms []*monarchv1.ChatMessage) []string {
	out := make([]string, len(ms))
	for i, m := range ms {
		out[i] = m.Body
	}
	return out
}

func join(s []string) string { return strings.Join(s, "|") }

// startGame creates a private room and joins it: an active game between a and b.
func startGame(t *testing.T, a, b *testenv.Player) string {
	t.Helper()
	g, err := a.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	return g.Msg.Game.Id
}

func gameChannel(id string) string { return "game:" + id }

func setStatus(t *testing.T, api *testenv.API, gameID, status string, endedAgo time.Duration) {
	t.Helper()
	if _, err := api.Env.Pool.Exec(ctx,
		`UPDATE games SET status = $2, ended_at = now() - $3::interval, updated_at = now() - $3::interval WHERE id = $1`,
		gameID, status, endedAgo.String()); err != nil {
		t.Fatal(err)
	}
}

func mod(t *testing.T, api *testenv.API, name string) *testenv.Player {
	t.Helper()
	p := api.NewPlayer(t, name)
	p.SetRole(t, "moderator")
	return p
}

func newID() string { return uuid.NewString() }

package game_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func staff(t *testing.T, api *testenv.API, name, role string) *testenv.Player {
	t.Helper()
	p := api.NewPlayer(t, name)
	p.SetRole(t, role)
	return p
}

func listGames(t *testing.T, p *testenv.Player, req *monarchv1.ListGamesRequest) *monarchv1.ListGamesResponse {
	t.Helper()
	res, err := p.Staff.Game.ListGames(context.Background(), connect.NewRequest(req))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func gameIDs(gs []*monarchv1.Game) map[string]bool {
	out := map[string]bool{}
	for _, g := range gs {
		out[g.Id] = true
	}
	return out
}

func TestAdminListGames(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")

	// g1: finished casual (alice white vs bob). g2: active rated (carol vs dave).
	// g3: waiting room by erin.
	alice, bob, g1 := startGame(t, api, tc(180, 0), false)
	foolsMate(t, alice, bob, g1)
	carol, _, g2 := startGame(t, api, tc(180, 0), true)
	erin := api.NewPlayer(t, "Erin")
	room, err := create(t, erin, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}

	all := listGames(t, mod, &monarchv1.ListGamesRequest{})
	ids := gameIDs(all.Games)
	if all.Page.Total != 3 || !ids[g1] || !ids[g2] || !ids[room.Id] {
		t.Fatalf("all = %d games %v", all.Page.Total, ids)
	}
	for _, g := range all.Games {
		if len(g.Moves) != 0 {
			t.Fatalf("list returned moves for %s", g.Id)
		}
	}
	if all.Games[0].Id != room.Id {
		t.Fatalf("newest first expected, got %s want %s", all.Games[0].Id, room.Id)
	}

	// by user (either colour)
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{UserId: bob.ID.String()}); r.Page.Total != 1 || r.Games[0].Id != g1 {
		t.Fatalf("by black player: %v", gameIDs(r.Games))
	}
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{UserId: carol.ID.String()}); r.Page.Total != 1 || r.Games[0].Id != g2 {
		t.Fatalf("by white player: %v", gameIDs(r.Games))
	}
	// status
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Status: monarchv1.GameStatus_GAME_STATUS_FINISHED}); r.Page.Total != 1 || r.Games[0].Id != g1 {
		t.Fatalf("finished: %v", gameIDs(r.Games))
	}
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Status: monarchv1.GameStatus_GAME_STATUS_WAITING}); r.Page.Total != 1 || r.Games[0].Id != room.Id {
		t.Fatalf("waiting: %v", gameIDs(r.Games))
	}
	// rated only
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{RatedOnly: true}); r.Page.Total != 1 || r.Games[0].Id != g2 {
		t.Fatalf("rated: %v", gameIDs(r.Games))
	}
	// termination
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Termination: monarchv1.Termination_TERMINATION_CHECKMATE}); r.Page.Total != 1 || r.Games[0].Id != g1 {
		t.Fatalf("checkmate: %v", gameIDs(r.Games))
	}
	// query: room code (normalised), and display name
	code := strings.ToLower(room.Code[:4]) + "-" + room.Code[4:]
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Query: code}); r.Page.Total != 1 || r.Games[0].Id != room.Id {
		t.Fatalf("by code %q: %v", code, gameIDs(r.Games))
	}
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Query: "eri"}); r.Page.Total != 1 || r.Games[0].Id != room.Id {
		t.Fatalf("by name: %v", gameIDs(r.Games))
	}
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Query: "%"}); r.Page.Total != 0 {
		t.Fatalf("wildcard must be escaped, got %d", r.Page.Total)
	}
	// paging
	p1 := listGames(t, mod, &monarchv1.ListGamesRequest{Page: &monarchv1.PageRequest{Page: 1, PageSize: 2}})
	p2 := listGames(t, mod, &monarchv1.ListGamesRequest{Page: &monarchv1.PageRequest{Page: 2, PageSize: 2}})
	if len(p1.Games) != 2 || len(p2.Games) != 1 || p1.Page.Total != 3 || p2.Page.Page != 2 || p1.Page.PageSize != 2 {
		t.Fatalf("paging: %d/%d total %d", len(p1.Games), len(p2.Games), p1.Page.Total)
	}
	if p2.Games[0].Id != g1 {
		t.Fatalf("page 2 = %s, want oldest %s", p2.Games[0].Id, g1)
	}

	// a code-shaped display name is still found by name, and code search works
	tam := api.NewPlayer(t, "Thanhtam")
	tamRoom, err := create(t, tam, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Query: "thanhtam"}); r.Page.Total != 1 || r.Games[0].Id != tamRoom.Id {
		t.Fatalf("code-shaped name: %v", gameIDs(r.Games))
	}
	if r := listGames(t, mod, &monarchv1.ListGamesRequest{Query: tamRoom.Code}); r.Page.Total != 1 || r.Games[0].Id != tamRoom.Id {
		t.Fatalf("code after name player: %v", gameIDs(r.Games))
	}
}

func TestAdminGetGameWithMoves(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), false)
	foolsMate(t, w, b, id)
	res, err := mod.Staff.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.AdminGameServiceGetGameRequest{GameId: id}))
	if err != nil {
		t.Fatal(err)
	}
	g := res.Msg.Game
	if len(g.Moves) != 4 || g.Moves[3].San != "Qh4#" || g.White.Id != w.ID.String() {
		t.Fatalf("game = %v", g)
	}

	// A waiting room is visible, with its code.
	e := api.NewPlayer(t, "Erin")
	room, _ := create(t, e, tc(60, 0), false, monarchv1.Color_COLOR_WHITE)
	res, err = mod.Staff.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.AdminGameServiceGetGameRequest{GameId: room.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Game.Status != monarchv1.GameStatus_GAME_STATUS_WAITING || res.Msg.Game.Code != room.Code {
		t.Fatalf("waiting room = %v (code %q)", res.Msg.Game.Status, res.Msg.Game.Code)
	}

	_, err = mod.Staff.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.AdminGameServiceGetGameRequest{GameId: uuid.NewString()}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
}

func TestAdminExportPgn(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), false)
	foolsMate(t, w, b, id)
	res, err := mod.Staff.Game.ExportPgn(context.Background(), connect.NewRequest(&monarchv1.ExportPgnRequest{GameId: id}))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.Msg.Pgn, "1. f3 e5 2. g4 Qh4# 0-1") || !strings.Contains(res.Msg.Pgn, "[Result \"0-1\"]") {
		t.Fatalf("pgn:\n%s", res.Msg.Pgn)
	}
	_, err = mod.Staff.Game.ExportPgn(context.Background(), connect.NewRequest(&monarchv1.ExportPgnRequest{GameId: uuid.NewString()}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
}

func abortGame(p *testenv.Player, id, reason string) (*monarchv1.Game, error) {
	res, err := p.Staff.Game.AbortGame(context.Background(), connect.NewRequest(&monarchv1.AbortGameRequest{GameId: id, Reason: reason}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func TestAdminAbortActive(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), true)
	mustMove(t, w, id, "e2e4", 0)
	mustMove(t, b, id, "e7e5", 1)
	mustMove(t, w, id, "g1f3", 2)
	ww, bw := w.Dial(t), b.Dial(t)
	before := count(t, api, `SELECT coalesce(sum(rating),0)::int FROM ratings`)
	outbox := count(t, api, `SELECT count(*) FROM progression_outbox`)
	if activeGameID(t, w) != id {
		t.Fatal("precondition: current game not set")
	}

	g, err := abortGame(mod, id, "cheating suspected")
	if err != nil {
		t.Fatal(err)
	}
	if g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED || g.Termination != monarchv1.Termination_TERMINATION_ABORTED || len(g.Moves) != 3 {
		t.Fatalf("game = %v %v moves %d", g.Status, g.Termination, len(g.Moves))
	}
	for name, ws := range map[string]*testenv.WS{"white": ww, "black": bw} {
		ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetGameEnded() != nil }).GetGameEnded()
		if ev.GameId != id || ev.Termination != monarchv1.Termination_TERMINATION_ABORTED {
			t.Fatalf("%s GameEnded = %v", name, ev)
		}
	}
	if after := count(t, api, `SELECT coalesce(sum(rating),0)::int FROM ratings`); after != before {
		t.Fatalf("ratings changed: %d -> %d", before, after)
	}
	if n := count(t, api, `SELECT count(*) FROM rating_changes`); n != 0 {
		t.Fatalf("rating_changes = %d", n)
	}
	if n := count(t, api, `SELECT count(*) FROM progression_outbox`); n != outbox {
		t.Fatalf("outbox grew for an aborted game")
	}
	if n := count(t, api, `SELECT count(*) FROM users WHERE current_game_id IS NOT NULL`); n != 0 {
		t.Fatalf("current_game_id not cleared on %d users", n)
	}
	var reason, tgt string
	var actor uuid.UUID
	var beforeJSON, afterJSON []byte
	if err := api.Env.Pool.QueryRow(context.Background(),
		`SELECT reason, target_id, actor_id, before, after FROM admin_audit_log WHERE action = 'game.abort'`).Scan(&reason, &tgt, &actor, &beforeJSON, &afterJSON); err != nil {
		t.Fatal(err)
	}
	if reason != "cheating suspected" || tgt != id || actor != mod.ID {
		t.Fatalf("audit = %q %q actor %s", reason, tgt, actor)
	}
	type snap struct {
		Status string `json:"status"`
		Ply    int32  `json:"ply"`
	}
	var bs, as snap
	if err := json.Unmarshal(beforeJSON, &bs); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(afterJSON, &as); err != nil {
		t.Fatal(err)
	}
	if bs != (snap{"active", 3}) || as != (snap{"aborted", 3}) {
		t.Fatalf("audit before/after = %s / %s", beforeJSON, afterJSON)
	}
}

func TestAdminAbortWaitingRoom(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	e := api.NewPlayer(t, "Erin")
	room, _ := create(t, e, tc(60, 0), false, monarchv1.Color_COLOR_WHITE)
	g, err := abortGame(mod, room.Id, "stale")
	if err != nil {
		t.Fatal(err)
	}
	if g.Status != monarchv1.GameStatus_GAME_STATUS_ABORTED {
		t.Fatalf("status = %v", g.Status)
	}
	if n := count(t, api, `SELECT count(*) FROM users WHERE current_game_id IS NOT NULL`); n != 0 {
		t.Fatalf("current_game_id not cleared")
	}
	// the creator can no longer join their own aborted room
	if _, err := join(e, room.Code); err == nil {
		t.Fatal("joined an aborted room")
	}
}

func TestAdminAbortFinishedFails(t *testing.T) {
	api, _ := start(t)
	mod := staff(t, api, "Modx", "moderator")
	w, b, id := startGame(t, api, tc(180, 0), false)
	foolsMate(t, w, b, id)
	base := count(t, api, `SELECT count(*) FROM admin_audit_log`)
	_, err := abortGame(mod, id, "late")
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	_, err = abortGame(mod, uuid.NewString(), "x")
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
	if n := count(t, api, `SELECT count(*) FROM admin_audit_log`); n != base {
		t.Fatalf("audit rows written by failed aborts: %d", n-base)
	}
}

func TestAdminGameAuthz(t *testing.T) {
	api, _ := start(t)
	_, _, id := startGame(t, api, tc(180, 0), false)
	ctx := context.Background()
	calls := map[string]func(c adminGameClient) error{
		"ListGames": func(c adminGameClient) error {
			_, err := c.ListGames(ctx, connect.NewRequest(&monarchv1.ListGamesRequest{}))
			return err
		},
		"GetGame": func(c adminGameClient) error {
			_, err := c.GetGame(ctx, connect.NewRequest(&monarchv1.AdminGameServiceGetGameRequest{GameId: id}))
			return err
		},
		"ExportPgn": func(c adminGameClient) error {
			_, err := c.ExportPgn(ctx, connect.NewRequest(&monarchv1.ExportPgnRequest{GameId: id}))
			return err
		},
		"AbortGame": func(c adminGameClient) error {
			_, err := c.AbortGame(ctx, connect.NewRequest(&monarchv1.AbortGameRequest{GameId: id, Reason: "x"}))
			return err
		},
	}
	calls["AnnulGame"] = func(c adminGameClient) error {
		_, err := c.AnnulGame(ctx, connect.NewRequest(&monarchv1.AnnulGameRequest{GameId: id, Reason: "x"}))
		return err
	}
	player := api.NewPlayer(t, "Plain")
	mod := staff(t, api, "Modx", "moderator")
	for name, call := range calls {
		if err := call(api.Guest().Staff.Game); connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("%s guest: %v", name, err)
		}
		if err := call(player.Staff.Game); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s player: %v", name, err)
		}
	}
	for _, name := range []string{"ListGames", "GetGame", "ExportPgn"} {
		if err := calls[name](mod.Staff.Game); err != nil {
			t.Errorf("%s moderator: %v", name, err)
		}
	}
	if err := calls["AbortGame"](mod.Staff.Game); err != nil {
		t.Errorf("AbortGame moderator: %v", err)
	}
	// The game is active, so a moderator passes authz and is refused by the state check.
	wantCode(t, calls["AnnulGame"](mod.Staff.Game), connect.CodeFailedPrecondition, apperr.MsgCannotAnnul)
}

type adminGameClient = monarchv1connect.AdminGameServiceClient

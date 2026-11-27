package game_test

import (
	"context"
	"regexp"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/testenv"
)

var t0 = time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)

func start(t *testing.T) (*testenv.API, *testenv.Clock) {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	clk := testenv.NewClock(t0)
	return testenv.StartAPI(t, testenv.New(t), testenv.WithClock(clk.Now)), clk
}

func tc(i, inc uint32) *monarchv1.TimeControl {
	return &monarchv1.TimeControl{InitialSeconds: i, IncrementSeconds: inc}
}

func create(t *testing.T, p *testenv.Player, tcl *monarchv1.TimeControl, rated bool, c monarchv1.Color) (*monarchv1.Game, error) {
	t.Helper()
	res, err := p.Game.CreateRoom(context.Background(), connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: tcl, Rated: rated, PreferredColor: c,
	}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func join(p *testenv.Player, code string) (*monarchv1.Game, error) {
	res, err := p.Game.JoinRoom(context.Background(), connect.NewRequest(&monarchv1.JoinRoomRequest{Code: code}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Game, nil
}

func get(t *testing.T, p *testenv.Player, id string) *monarchv1.GetGameResponse {
	t.Helper()
	res, err := p.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: id}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func wantCode(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	if connect.CodeOf(err) != code {
		t.Fatalf("code = %v (%v), want %v", connect.CodeOf(err), err, code)
	}
	if msg != "" && err.Error() != connect.NewError(code, errString(msg)).Error() {
		t.Fatalf("err = %q, want message %q", err, msg)
	}
}

type errString string

func (e errString) Error() string { return string(e) }

func activeGameID(t *testing.T, p *testenv.Player) string {
	t.Helper()
	res, err := p.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Me.ActiveGameId
}

func TestCreateJoinRoom(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())

	g, err := create(t, a, tc(180, 2), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`^[2-9A-HJKMNP-Z]{8}$`).MatchString(g.Code) {
		t.Fatalf("code = %q", g.Code)
	}
	if g.Status != monarchv1.GameStatus_GAME_STATUS_WAITING {
		t.Fatalf("status = %v", g.Status)
	}
	if want := t0.Add(30 * time.Minute); !g.DeadlineAt.AsTime().Equal(want) {
		t.Fatalf("waiting deadline = %v, want %v", g.DeadlineAt.AsTime(), want)
	}
	if g.White.Id != a.ID.String() || g.Black != nil {
		t.Fatalf("white=%v black=%v", g.White, g.Black)
	}

	code := g.Code[:4] + " - " + g.Code[4:]
	code = string([]byte(code)) // keep spacing/dash
	lower := ""
	for _, r := range code {
		if r >= 'A' && r <= 'Z' {
			r += 'a' - 'A'
		}
		lower += string(r)
	}
	joined, err := join(b, lower)
	if err != nil {
		t.Fatal(err)
	}
	if joined.Id != g.Id {
		t.Fatal("different game id")
	}

	for _, p := range []*testenv.Player{a, b} {
		r := get(t, p, g.Id)
		gg := r.Game
		if gg.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE {
			t.Fatalf("status = %v", gg.Status)
		}
		if gg.White.Id != a.ID.String() || gg.Black.Id != b.ID.String() {
			t.Fatalf("players %v %v", gg.White, gg.Black)
		}
		if want := t0.Add(30 * time.Second); !gg.DeadlineAt.AsTime().Equal(want) {
			t.Fatalf("deadline = %v, want %v", gg.DeadlineAt.AsTime(), want)
		}
		if gg.Clock.WhiteMs != 180000 || gg.Clock.BlackMs != 180000 {
			t.Fatalf("clock = %v", gg.Clock)
		}
		if gg.Category != monarchv1.RatingCategory_RATING_CATEGORY_BLITZ {
			t.Fatalf("category = %v", gg.Category)
		}
		if gg.Code != "" {
			t.Fatalf("code after start = %q", gg.Code)
		}
		if !r.ServerTime.AsTime().Equal(t0) {
			t.Fatalf("server_time = %v", r.ServerTime.AsTime())
		}
		if activeGameID(t, p) != g.Id {
			t.Fatalf("active_game_id mismatch for %s", p.ID)
		}
	}
}

func TestCreateRoomValidation(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	u := api.NewPlayer(t, "ursula")

	_, err := create(t, a, tc(420, 0), false, 0)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgBadTimeControl)
	_, err = create(t, a, tc(0, 0), true, 0)
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgUnlimitedCasual)
	if rg, err := create(t, u, tc(180, 2), true, 0); err != nil || !rg.Rated {
		t.Fatalf("rated room by unverified: rated=%v err=%v", rg.GetRated(), err)
	}

	g, err := create(t, a, tc(0, 0), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	if g.Category != monarchv1.RatingCategory_RATING_CATEGORY_UNSPECIFIED {
		t.Fatalf("category = %v", g.Category)
	}
	if g.White == nil && g.Black == nil {
		t.Fatal("creator has no seat")
	}
}

func TestOneGameAtATime(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	c := api.NewPlayer(t, "carol", testenv.Verified())
	if _, err := create(t, a, tc(180, 2), false, 0); err != nil {
		t.Fatal(err)
	}
	_, err := create(t, a, tc(180, 2), false, 0)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)

	gc, err := create(t, c, tc(180, 2), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, err = join(a, gc.Code)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)
	_, err = join(c, gc.Code)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgOwnRoom)
	_, err = join(c, "ZZZZZZZZ")
	wantCode(t, err, connect.CodeNotFound, apperr.MsgRoomNotFound)
}

func TestCreateRoomConcurrent(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = create(t, a, tc(180, 2), false, 0)
		}()
	}
	wg.Wait()
	ok, rejected := 0, 0
	for _, err := range errs {
		switch {
		case err == nil:
			ok++
		case connect.CodeOf(err) == connect.CodeFailedPrecondition:
			rejected++
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if ok != 1 || rejected != 1 {
		t.Fatalf("ok=%d rejected=%d", ok, rejected)
	}
}

func TestJoinRace(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())
	c := api.NewPlayer(t, "carol", testenv.Verified())
	g, err := create(t, a, tc(180, 2), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i, p := range []*testenv.Player{b, c} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = join(p, g.Code)
		}()
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		switch {
		case err == nil:
			ok++
		case connect.CodeOf(err) == connect.CodeNotFound || connect.CodeOf(err) == connect.CodeFailedPrecondition:
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if ok != 1 {
		t.Fatalf("successful joins = %d", ok)
	}
}

func TestWaitingRoomHiddenFromNonParticipants(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	c := api.NewPlayer(t, "carol", testenv.Verified())
	g, err := create(t, a, tc(180, 2), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	// A waiting room is hidden from strangers altogether (spec 12.13).
	_, err = c.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: g.Id}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
	if got := get(t, a, g.Id).Game.Code; got != g.Code {
		t.Fatalf("creator code = %q, want %q", got, g.Code)
	}
	_, err = c.Game.GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{GameId: uuid.NewString()}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgGameNotFound)
}

func TestGameStartedEvents(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())
	wsA := a.Dial(t)
	wsB := b.Dial(t)

	g, err := create(t, a, tc(180, 2), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := join(b, g.Code); err != nil {
		t.Fatal(err)
	}
	isStarted := func(ev *monarchv1.ServerEvent) bool { return ev.GetGameStarted() != nil }
	for name, ws := range map[string]*testenv.WS{"a": wsA, "b": wsB} {
		ev := ws.WaitFor(t, isStarted)
		if ev.GetGameStarted().Game.Id != g.Id {
			t.Fatalf("%s: wrong game", name)
		}
	}

	id := uuid.MustParse(g.Id)
	if err := api.App.Bus.Publish(context.Background(), realtime.GameTopic(id), &monarchv1.ServerEvent{
		Payload: &monarchv1.ServerEvent_DrawDeclined{DrawDeclined: &monarchv1.DrawDeclined{GameId: g.Id}},
	}); err != nil {
		t.Fatal(err)
	}
	isGame := func(ev *monarchv1.ServerEvent) bool {
		return ev.Topic == realtime.GameTopic(id) && ev.GetDrawDeclined() != nil
	}
	wsA.WaitFor(t, isGame)
	wsB.WaitFor(t, isGame)

	// A connection opened after the start gets the game topic from TopicLookup.
	wsA2 := a.Dial(t)
	if err := api.App.Bus.Publish(context.Background(), realtime.GameTopic(id), &monarchv1.ServerEvent{
		Payload: &monarchv1.ServerEvent_DrawDeclined{DrawDeclined: &monarchv1.DrawDeclined{GameId: g.Id}},
	}); err != nil {
		t.Fatal(err)
	}
	wsA2.WaitFor(t, isGame)
}

func TestLoadoutSnapshot(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())
	a.Grant(t, 100000)

	cat, err := a.Shop.ListCatalog(context.Background(), connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	pick := func(kind monarchv1.CatalogKind) string {
		for _, it := range cat.Msg.Items {
			if it.Kind == kind && !it.IsDefault && !it.RewardOnly && it.Price > 0 {
				return it.Id
			}
		}
		t.Fatalf("no item of kind %v", kind)
		return ""
	}
	p3, board := pick(monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D), pick(monarchv1.CatalogKind_CATALOG_KIND_BOARD)
	for _, id := range []string{p3, board} {
		if _, err := a.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: id})); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.Account.SetLoadout(context.Background(), connect.NewRequest(&monarchv1.SetLoadoutRequest{
		Loadout: &monarchv1.Loadout{Pieces_3D: p3, Board: board},
	})); err != nil {
		t.Fatal(err)
	}
	g, err := create(t, a, tc(180, 2), false, monarchv1.Color_COLOR_BLACK)
	if err != nil {
		t.Fatal(err)
	}
	if g.Black.Id != a.ID.String() {
		t.Fatal("creator should be black")
	}
	if g.Loadout.BlackPieces_3D != p3 || g.Loadout.Board != board {
		t.Fatalf("waiting loadout = %v", g.Loadout)
	}
	if _, err := join(b, g.Code); err != nil {
		t.Fatal(err)
	}
	l := get(t, b, g.Id).Game.Loadout
	if l.BlackPieces_3D != p3 || l.Board != board {
		t.Fatalf("loadout = %v", l)
	}
	if l.WhitePieces_3D == "" || l.WhitePieces_3D == p3 || l.WhitePieces_2D == "" || l.BlackPieces_2D == "" {
		t.Fatalf("defaults not frozen: %v", l)
	}
}

func TestListMyGames(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	b := api.NewPlayer(t, "bob", testenv.Verified())
	g, err := create(t, a, tc(180, 2), false, 0)
	if err != nil {
		t.Fatal(err)
	}
	list := func(p *testenv.Player, st monarchv1.GameStatus) *monarchv1.ListMyGamesResponse {
		res, err := p.Game.ListMyGames(context.Background(), connect.NewRequest(&monarchv1.ListMyGamesRequest{Status: st}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	if r := list(a, 0); len(r.Games) != 1 || r.Games[0].Id != g.Id || r.Page.Total != 1 || r.Games[0].Code != g.Code {
		t.Fatalf("list = %v", r)
	}
	if r := list(b, 0); len(r.Games) != 0 {
		t.Fatalf("bob sees %v", r.Games)
	}
	if _, err := join(b, g.Code); err != nil {
		t.Fatal(err)
	}
	if r := list(b, monarchv1.GameStatus_GAME_STATUS_ACTIVE); len(r.Games) != 1 || len(r.Games[0].Moves) != 0 {
		t.Fatalf("active list = %v", r)
	}
	if r := list(b, monarchv1.GameStatus_GAME_STATUS_FINISHED); len(r.Games) != 0 {
		t.Fatalf("finished list = %v", r.Games)
	}
}

func TestListMyGamesHugePage(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "alice", testenv.Verified())
	if _, err := create(t, a, tc(180, 2), false, 0); err != nil {
		t.Fatal(err)
	}
	res, err := a.Game.ListMyGames(context.Background(), connect.NewRequest(&monarchv1.ListMyGamesRequest{
		Page: &monarchv1.PageRequest{Page: 4294967295, PageSize: 50},
	}))
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Msg.Games) != 0 || res.Msg.Page.Total != 1 {
		t.Fatalf("resp = %v", res.Msg)
	}
}

func TestCreateRoomBlockedInMaintenance(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	if err := api.App.System.SetMaintenance(context.Background(), true, "x", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	_, err := create(t, a, tc(300, 0), false, monarchv1.Color_COLOR_WHITE)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgMaintenance)
}

func TestJoinRoomBlockedInMaintenance(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	b := api.NewPlayer(t, "Bob", testenv.Verified())
	g, err := create(t, a, tc(300, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	if err := api.App.System.SetMaintenance(context.Background(), true, "x", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	_, err = join(b, g.Code)
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgMaintenance)
}

func TestMakeMoveAllowedInMaintenance(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	b := api.NewPlayer(t, "Bob", testenv.Verified())
	g, err := create(t, a, tc(300, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := join(b, g.Code); err != nil {
		t.Fatal(err)
	}
	if err := api.App.System.SetMaintenance(context.Background(), true, "x", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	mustMove(t, a, g.Id, "e2e4", 0)
}

func softDelete(t *testing.T, api *testenv.API, p *testenv.Player) {
	t.Helper()
	if _, err := api.Env.Pool.Exec(context.Background(), `UPDATE users SET deleted_at = now() WHERE id = $1`, p.ID); err != nil {
		t.Fatal(err)
	}
}

// A soft-deleted account (session not revoked yet) cannot open or join rooms,
// and nobody can join the room of a deleted creator.
func TestDeletedUserCannotUseRooms(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	creator := api.NewPlayer(t, "creator")
	joiner := api.NewPlayer(t, "joiner")
	ghost := api.NewPlayer(t, "ghost")
	g, err := create(t, creator, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	softDelete(t, api, creator)
	_, err = joiner.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Code}))
	wantCode(t, err, connect.CodeNotFound, apperr.MsgRoomNotFound)

	softDelete(t, api, ghost)
	_, err = create(t, ghost, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	wantCode(t, err, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	open, err := create(t, joiner, tc(180, 0), false, monarchv1.Color_COLOR_WHITE)
	if err != nil {
		t.Fatal(err)
	}
	_, err = ghost.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: open.Code}))
	wantCode(t, err, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
}

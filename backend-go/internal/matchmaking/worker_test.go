package matchmaking_test

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/matchmaking"
	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/testenv"
)

func tick(t *testing.T, api *testenv.API) {
	t.Helper()
	if err := api.App.Matchmaker.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func activeGame(t *testing.T, p *testenv.Player) string {
	t.Helper()
	res, err := p.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Me.ActiveGameId
}

func isMatchFound(ev *monarchv1.ServerEvent) bool { return ev.GetMatchFound() != nil }

func queued(t *testing.T, api *testenv.API, p *testenv.Player) bool {
	t.Helper()
	_, _, ok, err := api.App.Queue.Get(context.Background(), p.ID)
	if err != nil {
		t.Fatal(err)
	}
	return ok
}

func abort(t *testing.T, p *testenv.Player, gameID string) {
	t.Helper()
	if _, err := p.Game.Abort(context.Background(), connect.NewRequest(&monarchv1.AbortRequest{GameId: gameID})); err != nil {
		t.Fatal(err)
	}
}

func TestWorkerMatchesPair(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	b := api.NewPlayer(t, "Bob", testenv.Verified())
	wa, wb := a.Dial(t), b.Dial(t)
	if err := join(a, 180, 0, true); err != nil {
		t.Fatal(err)
	}
	if err := join(b, 180, 0, true); err != nil {
		t.Fatal(err)
	}
	tick(t, api)

	ma := wa.WaitFor(t, isMatchFound).GetMatchFound()
	mb := wb.WaitFor(t, isMatchFound).GetMatchFound()
	if ma.GameId == "" || ma.GameId != mb.GameId {
		t.Fatalf("game ids %q %q", ma.GameId, mb.GameId)
	}
	if ma.Color == mb.Color || ma.Color == monarchv1.Color_COLOR_UNSPECIFIED || mb.Color == monarchv1.Color_COLOR_UNSPECIFIED {
		t.Fatalf("colours %v %v", ma.Color, mb.Color)
	}
	res, err := a.Game.GetGame(ctx, connect.NewRequest(&monarchv1.GetGameRequest{GameId: ma.GameId}))
	if err != nil {
		t.Fatal(err)
	}
	g := res.Msg.Game
	if g.Status != monarchv1.GameStatus_GAME_STATUS_ACTIVE || !g.Rated || g.Code != "" {
		t.Fatalf("game = %+v", g)
	}
	whiteID := g.White.Id
	if (ma.Color == monarchv1.Color_COLOR_WHITE) != (whiteID == a.ID.String()) {
		t.Fatalf("a colour %v but white is %s", ma.Color, whiteID)
	}
	for _, p := range []*testenv.Player{a, b} {
		if n, _ := api.App.Queue.Size(ctx, matchmaking.Pool{TC: tcSettings(180, 0), Rated: true}); n != 0 {
			t.Fatalf("queue size = %d", n)
		}
		if got := activeGame(t, p); got != ma.GameId {
			t.Fatalf("active game %q, want %q", got, ma.GameId)
		}
	}
}

func TestRematchCooldown(t *testing.T) {
	api, clk := start(t)
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	b := api.NewPlayer(t, "Bob", testenv.Verified())
	wa := a.Dial(t)
	b.Dial(t)
	for _, p := range []*testenv.Player{a, b} {
		if err := join(p, 180, 0, true); err != nil {
			t.Fatal(err)
		}
	}
	tick(t, api)
	gid := wa.WaitFor(t, isMatchFound).GetMatchFound().GameId
	abort(t, a, gid)
	for _, p := range []*testenv.Player{a, b} {
		if err := join(p, 180, 0, true); err != nil {
			t.Fatal(err)
		}
	}
	// Waited far past the 30 s "any opponent" mark, still blocked for 2 minutes.
	for _, step := range []time.Duration{time.Second, 40 * time.Second, 78 * time.Second} { // 1s, 41s, 119s
		clk.Advance(step)
		tick(t, api)
		if !queued(t, api, a) || !queued(t, api, b) || activeGame(t, a) != "" {
			t.Fatalf("rematched during cooldown (+%v)", step)
		}
	}
	clk.Advance(2 * time.Second) // 121 s after the first match
	tick(t, api)
	if g := activeGame(t, a); g == "" || g == gid || activeGame(t, b) != g {
		t.Fatalf("no rematch after cooldown: a=%q b=%q", g, activeGame(t, b))
	}
}

func TestMatchSkipsUserWithActiveGame(t *testing.T) {
	api, clk := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bob")
	wa := a.Dial(t)
	b.Dial(t)
	if err := join(a, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	pool, entryA, ok, err := api.App.Queue.Get(ctx, a.ID)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	if _, err := a.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{TimeControl: tcp(300, 0)})); err != nil {
		t.Fatal(err)
	}
	// Slip past the Leave that CreateRoom performs, as a racing JoinQueue could.
	if ok, err := api.App.Queue.Requeue(ctx, pool, entryA); err != nil || !ok {
		t.Fatal(ok, err)
	}
	clk.Advance(3 * time.Second)
	if err := join(b, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	_, entryB, _, _ := api.App.Queue.Get(ctx, b.ID)
	clk.Advance(time.Second)
	tick(t, api)

	if activeGame(t, b) != "" {
		t.Fatal("B was given a game")
	}
	_, after, ok, _ := api.App.Queue.Get(ctx, b.ID)
	if !ok || !after.JoinedAt.Equal(entryB.JoinedAt) {
		t.Fatalf("B entry after = %+v %v, want joined %v", after, ok, entryB.JoinedAt)
	}
	if queued(t, api, a) {
		t.Fatal("A still queued")
	}
	ev := wa.WaitFor(t, func(ev *monarchv1.ServerEvent) bool {
		qs := ev.GetQueueStatus()
		return qs != nil && !qs.InQueue
	})
	if ev == nil {
		t.Fatal("A got no QueueStatus{false}")
	}
}

func TestOfflineQueuedUserDropped(t *testing.T) {
	api, clk := start(t)
	a := api.NewPlayer(t, "Alice") // never dials: offline
	b := api.NewPlayer(t, "Bob")
	b.Dial(t)
	if err := join(a, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	if err := join(b, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	tick(t, api) // first sighting: A is offline from here on
	clk.Advance(9 * time.Second)
	tick(t, api)
	if !queued(t, api, a) || !queued(t, api, b) || activeGame(t, b) != "" {
		t.Fatal("at 9 s both must still wait and no game may exist")
	}
	clk.Advance(time.Second)
	tick(t, api)
	if queued(t, api, a) {
		t.Fatal("offline A still queued at 10 s")
	}
	if !queued(t, api, b) || activeGame(t, b) != "" || activeGame(t, a) != "" {
		t.Fatal("B must still wait, with no game")
	}
}

func TestTwoWorkersNoDoubleMatch(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	clk := testenv.NewClock(t0)
	apis := testenv.StartAPIs(t, env, 2, testenv.WithClock(clk.Now))
	ctx := context.Background()
	var players []*testenv.Player
	for _, name := range []string{"Pla1", "Pla2", "Pla3", "Pla4", "Pla5", "Pla6"} {
		p := apis[0].NewPlayer(t, name)
		p.Dial(t)
		if err := join(p, 180, 0, false); err != nil {
			t.Fatal(err)
		}
		players = append(players, p)
	}
	// Distinct lock keys so both workers really run at once and race on Claim.
	mk := func(a *testenv.API, key string) *matchmaking.Worker {
		return matchmaking.NewWorker(matchmaking.WorkerDeps{
			Queue: a.App.Queue, Game: a.App.Game, Bus: a.App.Bus, Settings: a.App.Settings, Redis: env.Redis,
			Lock: leader.New(env.Redis, key, 2*time.Second), Now: clk.Now,
		}, 0)
	}
	workers := []*matchmaking.Worker{mk(apis[0], "leader:test:a"), mk(apis[1], "leader:test:b")}
	var wg sync.WaitGroup
	for _, w := range workers {
		for range 20 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if err := w.Tick(ctx); err != nil {
					t.Error(err)
				}
			}()
		}
	}
	wg.Wait()
	var total int
	if err := env.Pool.QueryRow(ctx, `SELECT count(*) FROM games WHERE status = 'active' AND source = 'queue'`).Scan(&total); err != nil {
		t.Fatal(err)
	}
	if total != 3 {
		t.Fatalf("active games = %d, want 3", total)
	}
	for _, p := range players {
		var n int
		if err := env.Pool.QueryRow(ctx, `SELECT count(*) FROM games WHERE status = 'active' AND (white_id = $1 OR black_id = $1)`, p.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Fatalf("player %s has %d active games", p.ID, n)
		}
	}
}

func TestOnlyLeaderTicks(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	apis := testenv.StartAPIs(t, env, 2)
	a := apis[0].NewPlayer(t, "Alice")
	b := apis[0].NewPlayer(t, "Bob")
	a.Dial(t)
	b.Dial(t)
	tick(t, apis[0]) // takes the leader lock
	for _, p := range []*testenv.Player{a, b} {
		if err := join(p, 180, 0, false); err != nil {
			t.Fatal(err)
		}
	}
	tick(t, apis[1])
	if activeGame(t, a) != "" || !queued(t, apis[0], a) {
		t.Fatal("a follower matched players")
	}
	tick(t, apis[0])
	if activeGame(t, a) == "" {
		t.Fatal("the leader did not match")
	}
}

// equip buys the n-th purchasable non-default item of each kind and sets them
// as p's loadout; it returns the chosen ids.
func equip(t *testing.T, p *testenv.Player, n int) (p3, p2, board string) {
	t.Helper()
	ctx := context.Background()
	p.Grant(t, 100000)
	cat, err := p.Shop.ListCatalog(ctx, connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	pick := func(kind monarchv1.CatalogKind) string {
		k := 0
		for _, it := range cat.Msg.Items {
			if it.Kind == kind && !it.IsDefault && !it.RewardOnly && it.Price > 0 {
				if k == n {
					return it.Id
				}
				k++
			}
		}
		t.Fatalf("no item #%d of kind %v", n, kind)
		return ""
	}
	p3, p2, board = pick(monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D), pick(monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D), pick(monarchv1.CatalogKind_CATALOG_KIND_BOARD)
	for _, id := range []string{p3, p2, board} {
		if _, err := p.Shop.Buy(ctx, connect.NewRequest(&monarchv1.BuyRequest{ItemId: id})); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{
		Loadout: &monarchv1.Loadout{Pieces_3D: p3, Pieces_2D: p2, Board: board},
	})); err != nil {
		t.Fatal(err)
	}
	return p3, p2, board
}

func TestFirstInQueuePlaysWhite(t *testing.T) {
	for _, aFirst := range []bool{true, false} {
		api, clk := start(t)
		ctx := context.Background()
		a := api.NewPlayer(t, "Alice")
		b := api.NewPlayer(t, "Bob")
		a.Dial(t)
		b.Dial(t)
		first, second := a, b
		if !aFirst {
			first, second = b, a
		}
		// Different loadouts: the board and white pieces are the first
		// player's, the black pieces the second's.
		f3, f2, fBoard := equip(t, first, 0)
		s3, s2, _ := equip(t, second, 1)
		if f3 == s3 || f2 == s2 {
			t.Fatalf("test needs distinct pieces: %s %s / %s %s", f3, f2, s3, s2)
		}
		if err := join(first, 180, 0, false); err != nil {
			t.Fatal(err)
		}
		clk.Advance(2 * time.Second)
		if err := join(second, 180, 0, false); err != nil {
			t.Fatal(err)
		}
		tick(t, api)
		res, err := a.Game.GetGame(ctx, connect.NewRequest(&monarchv1.GetGameRequest{GameId: activeGame(t, a)}))
		if err != nil {
			t.Fatal(err)
		}
		g := res.Msg.Game
		if g.White.Id != first.ID.String() || g.Black.Id != second.ID.String() {
			t.Fatalf("aFirst=%v: first joiner must be white: white=%s black=%s", aFirst, g.White.Id, g.Black.Id)
		}
		l := g.Loadout
		if l.Board != fBoard {
			t.Fatalf("board = %q, want white player's %q", l.Board, fBoard)
		}
		if l.WhitePieces_3D != f3 || l.WhitePieces_2D != f2 || l.BlackPieces_3D != s3 || l.BlackPieces_2D != s2 {
			t.Fatalf("loadout = %v, want white %s %s black %s %s", l, f3, f2, s3, s2)
		}
	}
}

func TestQueueStatusPeriodic(t *testing.T) {
	api, clk := start(t)
	a := api.NewPlayer(t, "Alice")
	wa := a.Dial(t)
	if err := join(a, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	for range 24 { // 12 s in 500 ms steps
		tick(t, api)
		clk.Advance(500 * time.Millisecond)
	}
	tick(t, api)
	var periodic []uint32
	for _, ev := range wa.Drain(300 * time.Millisecond) {
		if qs := ev.GetQueueStatus(); qs != nil && qs.InQueue && qs.WaitedSeconds > 0 {
			if qs.PlayersInPool != 1 || qs.TimeControl.InitialSeconds != 180 || qs.Rated {
				t.Fatalf("status = %+v", qs)
			}
			periodic = append(periodic, qs.WaitedSeconds)
		}
	}
	if len(periodic) != 2 || periodic[0] != 5 || periodic[1] != 10 {
		t.Fatalf("periodic waited_seconds = %v, want [5 10]", periodic)
	}
}

func tcSettings(i, inc uint32) settings.TimeControl {
	return settings.TimeControl{InitialSeconds: i, IncrementSeconds: inc}
}

func TestTickCancelledAfterClaimKeepsPair(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bob")
	a.Dial(t)
	b.Dial(t)
	for _, p := range []*testenv.Player{a, b} {
		if err := join(p, 180, 0, false); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	api.App.Matchmaker.SetAfterClaimForTest(cancel) // shutdown right after Claim
	_ = api.App.Matchmaker.Tick(ctx)
	ga, gb := activeGame(t, a), activeGame(t, b)
	if ga == "" || ga != gb {
		// Otherwise both must be back in the queue; never silently gone.
		if !queued(t, api, a) || !queued(t, api, b) {
			t.Fatalf("pair lost: a game %q (queued %v), b game %q (queued %v)", ga, queued(t, api, a), gb, queued(t, api, b))
		}
	}
	if ga == "" && !queued(t, api, a) {
		t.Fatal("a neither in a game nor queued")
	}
}

// waitOnline polls Redis presence until the user's online state is want.
func waitOnline(t *testing.T, api *testenv.API, id uuid.UUID, want bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		m, err := realtime.OnlineMany(context.Background(), api.Env.Redis, []uuid.UUID{id})
		if err != nil {
			t.Fatal(err)
		}
		if m[id] == want {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("user %s online != %v after 3s", id, want)
}

// A player who waited long and then disconnects is dropped only after being
// continuously offline for 10 s, counted from the first tick that saw them offline.
func TestOfflineDropCountsFromDisconnect(t *testing.T) {
	api, clk := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "Alice")
	wa := a.Dial(t)
	if err := join(a, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	sub := api.Env.Redis.Subscribe(ctx, "rt:ev:user:"+a.ID.String())
	t.Cleanup(func() { _ = sub.Close() })
	if _, err := sub.Receive(ctx); err != nil { // subscription confirmed
		t.Fatal(err)
	}
	clk.Advance(60 * time.Second)
	tick(t, api) // online: nothing to drop
	wa.Close()
	waitOnline(t, api, a.ID, false)
	tick(t, api) // first offline sighting
	clk.Advance(9 * time.Second)
	tick(t, api)
	if !queued(t, api, a) {
		t.Fatal("dropped after 9 s offline although it waited 60 s")
	}
	clk.Advance(time.Second)
	tick(t, api)
	if queued(t, api, a) {
		t.Fatal("still queued after 10 s offline")
	}
	for {
		msg, err := sub.ReceiveMessage(ctx)
		if err != nil {
			t.Fatal("no QueueStatus{false} published:", err)
		}
		if strings.Contains(msg.Payload, "queueStatus") && !strings.Contains(msg.Payload, "inQueue") {
			break
		}
	}
}

// Offline time resets when the player comes back: 5 s + 6 s with a reconnect between stays queued.
func TestOfflineCountResetsWhenBackOnline(t *testing.T) {
	api, clk := start(t)
	a := api.NewPlayer(t, "Alice")
	wa := a.Dial(t)
	if err := join(a, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	wa.Close()
	waitOnline(t, api, a.ID, false)
	tick(t, api)
	clk.Advance(5 * time.Second)
	tick(t, api)
	wa = a.Dial(t)
	waitOnline(t, api, a.ID, true)
	tick(t, api) // seen online: the counter is cleared
	wa.Close()
	waitOnline(t, api, a.ID, false)
	tick(t, api) // new offline period starts here
	clk.Advance(6 * time.Second)
	tick(t, api)
	if !queued(t, api, a) {
		t.Fatal("dropped although neither offline period reached 10 s")
	}
}

// A time control removed by an admin empties its pool and is never matched in.
func TestRemovedTimeControlEmptiesPool(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bob")
	wa, _ := a.Dial(t), b.Dial(t)
	for _, p := range []*testenv.Player{a, b} {
		if err := join(p, 180, 0, false); err != nil {
			t.Fatal(err)
		}
	}
	if err := api.App.Settings.Set(ctx, "time_controls", []byte(`[{"initial_seconds":300,"increment_seconds":0}]`), uuid.Nil); err != nil {
		t.Fatal(err)
	}
	tick(t, api)
	if queued(t, api, a) || queued(t, api, b) {
		t.Fatal("players still queued in a removed time control")
	}
	if activeGame(t, a) != "" {
		t.Fatal("a game was created in a removed time control")
	}
	wa.WaitFor(t, func(ev *monarchv1.ServerEvent) bool {
		qs := ev.GetQueueStatus()
		return qs != nil && !qs.InQueue
	})
}

// Entering a room (or another game) while queued tells the user's other tabs the search ended.
func TestCreateRoomWhileQueuedPublishesQueueStatus(t *testing.T) {
	api, _ := start(t)
	a := api.NewPlayer(t, "Alice", testenv.Verified())
	wa := a.Dial(t)
	if err := join(a, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Game.CreateRoom(context.Background(), connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: tcp(180, 0), PreferredColor: monarchv1.Color_COLOR_WHITE,
	})); err != nil {
		t.Fatal(err)
	}
	wa.WaitFor(t, func(ev *monarchv1.ServerEvent) bool {
		qs := ev.GetQueueStatus()
		return qs != nil && !qs.InQueue
	})
	if queued(t, api, a) {
		t.Fatal("still queued")
	}
}

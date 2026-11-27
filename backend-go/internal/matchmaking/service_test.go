package matchmaking_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func start(t *testing.T) (*testenv.API, *testenv.Clock) {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	clk := testenv.NewClock(t0)
	return testenv.StartAPI(t, testenv.New(t), testenv.WithClock(clk.Now)), clk
}

func tcp(i, inc uint32) *monarchv1.TimeControl {
	return &monarchv1.TimeControl{InitialSeconds: i, IncrementSeconds: inc}
}

func join(p *testenv.Player, i, inc uint32, rated bool) error {
	_, err := p.Matchmaking.JoinQueue(context.Background(), connect.NewRequest(&monarchv1.JoinQueueRequest{TimeControl: tcp(i, inc), Rated: rated}))
	return err
}

func status(t *testing.T, p *testenv.Player) *monarchv1.GetQueueStatusResponse {
	t.Helper()
	res, err := p.Matchmaking.GetQueueStatus(context.Background(), connect.NewRequest(&monarchv1.GetQueueStatusRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func wantErr(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	ce := new(connect.Error)
	if err == nil || !asConnect(err, ce) {
		t.Fatalf("err = %v, want %v", err, code)
	}
	if ce.Code() != code || ce.Message() != msg {
		t.Fatalf("err = %v / %q, want %v / %q", ce.Code(), ce.Message(), code, msg)
	}
}

func asConnect(err error, out *connect.Error) bool {
	if ce, ok := err.(*connect.Error); ok {
		*out = *ce
		return true
	}
	return false
}

func TestJoinQueueTwiceSingleEntry(t *testing.T) {
	api, clk := start(t)
	p := api.NewPlayer(t, "Alice")
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := join(p, 180, 0, false); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if err := join(p, 300, 0, false); err != nil {
		t.Fatal(err)
	}
	pool, e, ok, err := api.App.Queue.Get(context.Background(), p.ID)
	if err != nil || !ok || pool.Key() != "300+0:c" {
		t.Fatalf("get = %v %+v %v %v", pool.Key(), e, ok, err)
	}
	if n, _ := api.App.Queue.Size(context.Background(), blitz(0)); n != 1 {
		t.Fatalf("size = %d", n)
	}
	if pools, _ := api.App.Queue.Pools(context.Background()); len(pools) != 1 {
		t.Fatalf("pools = %+v", pools)
	}
	first := status(t, p)
	clk.Advance(10 * time.Second)
	if err := join(p, 300, 0, false); err != nil {
		t.Fatal(err)
	}
	_, e2, _, _ := api.App.Queue.Get(context.Background(), p.ID)
	if !e2.JoinedAt.Equal(e.JoinedAt) {
		t.Fatalf("joined_at changed: %v -> %v", e.JoinedAt, e2.JoinedAt)
	}
	if st := status(t, p); st.WaitedSeconds != 10 || !st.InQueue || first.WaitedSeconds != 0 {
		t.Fatalf("status = %+v (first %+v)", st, first)
	}
}

func TestJoinQueueValidation(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	ok := api.NewPlayer(t, "Alice", testenv.Verified())
	unverified := api.NewPlayer(t, "Bob")
	busy := api.NewPlayer(t, "Carol", testenv.Verified())
	if _, err := busy.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{TimeControl: tcp(300, 0)})); err != nil {
		t.Fatal(err)
	}

	wantErr(t, join(ok, 0, 0, false), connect.CodeInvalidArgument, apperr.MsgBadTimeControl)
	wantErr(t, join(ok, 7, 7, false), connect.CodeInvalidArgument, apperr.MsgBadTimeControl)
	wantErr(t, join(busy, 300, 0, false), connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)
	if err := join(unverified, 300, 0, false); err != nil {
		t.Fatalf("casual unverified: %v", err)
	}
	if err := join(ok, 300, 0, true); err != nil {
		t.Fatalf("rated verified: %v", err)
	}
	if err := join(unverified, 300, 0, true); err != nil {
		t.Fatalf("rated unverified: %v", err)
	}
	if st := status(t, unverified); !st.InQueue || !st.Rated {
		t.Fatalf("unverified rated status = %+v", st)
	}
	if _, err := ok.Matchmaking.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("missing time control: %v", err)
	}

	if err := api.App.System.SetMaintenance(ctx, true, "bảo trì", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	wantErr(t, join(ok, 300, 0, false), connect.CodeFailedPrecondition, apperr.MsgMaintenance)
}

func TestQueueStatusEvents(t *testing.T) {
	api, _ := start(t)
	p := api.NewPlayer(t, "Alice")
	ws := p.Dial(t)
	if err := join(p, 300, 0, false); err != nil {
		t.Fatal(err)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetQueueStatus() != nil })
	qs := ev.GetQueueStatus()
	if !qs.InQueue || qs.PlayersInPool != 1 || qs.WaitedSeconds != 0 || qs.TimeControl.InitialSeconds != 300 || qs.Rated {
		t.Fatalf("join event = %+v", qs)
	}
	if _, err := p.Matchmaking.LeaveQueue(context.Background(), connect.NewRequest(&monarchv1.LeaveQueueRequest{})); err != nil {
		t.Fatal(err)
	}
	ev = ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetQueueStatus() != nil })
	if ev.GetQueueStatus().InQueue {
		t.Fatalf("leave event = %+v", ev.GetQueueStatus())
	}
	// Idempotent: a second leave succeeds and publishes nothing.
	if _, err := p.Matchmaking.LeaveQueue(context.Background(), connect.NewRequest(&monarchv1.LeaveQueueRequest{})); err != nil {
		t.Fatal(err)
	}
	if evs := ws.Drain(300 * time.Millisecond); len(evs) != 0 {
		t.Fatalf("unexpected events %v", evs)
	}
}

func TestGetMeShowsQueue(t *testing.T) {
	api, _ := start(t)
	p := api.NewPlayer(t, "Alice")
	me := func() *monarchv1.Me {
		res, err := p.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Me
	}
	if me().Queue != nil {
		t.Fatal("queue set before joining")
	}
	if err := join(p, 180, 2, false); err != nil {
		t.Fatal(err)
	}
	q := me().Queue
	if q == nil || q.TimeControl.InitialSeconds != 180 || q.TimeControl.IncrementSeconds != 2 || q.Rated || !q.JoinedAt.AsTime().Equal(t0) {
		t.Fatalf("queue = %+v", q)
	}
}

func TestCreateRoomLeavesQueue(t *testing.T) {
	api, _ := start(t)
	p := api.NewPlayer(t, "Alice")
	if err := join(p, 300, 0, false); err != nil {
		t.Fatal(err)
	}
	if !status(t, p).InQueue {
		t.Fatal("not in queue")
	}
	if _, err := p.Game.CreateRoom(context.Background(), connect.NewRequest(&monarchv1.CreateRoomRequest{TimeControl: tcp(300, 0)})); err != nil {
		t.Fatal(err)
	}
	if st := status(t, p); st.InQueue {
		t.Fatalf("still in queue: %+v", st)
	}
}

func TestJoinRoomLeavesQueue(t *testing.T) {
	api, _ := start(t)
	host := api.NewPlayer(t, "Alice")
	guest := api.NewPlayer(t, "Bob")
	res, err := host.Game.CreateRoom(context.Background(), connect.NewRequest(&monarchv1.CreateRoomRequest{TimeControl: tcp(300, 0)}))
	if err != nil {
		t.Fatal(err)
	}
	if err := join(guest, 180, 0, false); err != nil {
		t.Fatal(err)
	}
	if _, err := guest.Game.JoinRoom(context.Background(), connect.NewRequest(&monarchv1.JoinRoomRequest{Code: res.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	if status(t, guest).InQueue {
		t.Fatal("still in queue after JoinRoom")
	}
}

func TestJoinQueueWaitsForUserLock(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	p := api.NewPlayer(t, "Alice")
	// Hold the user row lock and set current_game_id, as a committing CreateRoom would.
	tx, err := api.Env.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", p.ID); err != nil {
		t.Fatal(err)
	}
	errCh := make(chan error, 1)
	go func() { errCh <- join(p, 300, 0, false) }()
	select {
	case err := <-errCh:
		t.Fatalf("JoinQueue did not wait for the user lock: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	gid := uuid.New()
	if _, err := tx.Exec(ctx, "INSERT INTO games (id, creator_id, status, initial_seconds, increment_seconds, rated, fen, white_ms, black_ms, created_at, updated_at) VALUES ($1,$2,'waiting',300,0,false,'x',0,0,now(),now())", gid, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, "UPDATE users SET current_game_id = $1 WHERE id = $2", gid, p.ID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	wantErr(t, <-errCh, connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)
	if _, _, ok, _ := api.App.Queue.Get(ctx, p.ID); ok {
		t.Fatal("user queued while holding an active game")
	}
}

// The account is soft-deleted after the request was authenticated, while it
// waits for the user row lock: JoinQueue must notice under the lock.
func TestDeletedWhileWaitingCannotJoinQueue(t *testing.T) {
	api, _ := start(t)
	ctx := context.Background()
	p := api.NewPlayer(t, "ghostq", testenv.Verified())
	tx, err := api.Env.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", p.ID); err != nil {
		t.Fatal(err)
	}
	errCh := make(chan error, 1)
	go func() { errCh <- join(p, 180, 0, true) }()
	select {
	case err := <-errCh:
		t.Fatalf("JoinQueue did not wait for the user lock: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	if _, err := tx.Exec(ctx, "UPDATE users SET deleted_at = now() WHERE id = $1", p.ID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	wantErr(t, <-errCh, connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	if _, _, ok, _ := api.App.Queue.Get(ctx, p.ID); ok {
		t.Fatal("deleted user was queued")
	}
}

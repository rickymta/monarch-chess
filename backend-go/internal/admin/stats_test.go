package admin_test

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/admin"
	"monarch/backend/internal/platform/leader"
	"monarch/backend/internal/testenv"
)

func newStatsWorker(env *testenv.Env, api *testenv.API) *admin.StatsWorker {
	return admin.NewStatsWorker(admin.StatsDeps{
		Queries: env.Queries, Redis: env.Redis, Queue: api.App.Queue,
		Now: func() time.Time { return time.Now().UTC() },
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}, leader.New(env.Redis, "leader:adminstats", 15*time.Second), 0)
}

func isAdminStats(ev *monarchv1.ServerEvent) bool { return ev.GetAdminStats() != nil }

func TestStaffGetsAdminTopic(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	player := api.NewPlayer(t, "Plain")

	modWS := mod.DialAdmin(t)
	playerWS := player.Dial(t)

	if err := newStatsWorker(env, api).Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	ev := modWS.WaitFor(t, isAdminStats)
	if ev.Topic != "admin" || ev.GetAdminStats().OnlineUsers < 1 {
		t.Fatalf("event = %v", ev)
	}
	for _, e := range playerWS.Drain(time.Second) {
		if isAdminStats(e) {
			t.Fatalf("player received admin event: %v", e)
		}
	}
}

func TestStatsWorkerSingleLeader(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "admin")
	ws := mod.DialAdmin(t)

	a, b := newStatsWorker(env, api), newStatsWorker(env, api)
	ctx := context.Background()
	if err := a.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	if err := b.Tick(ctx); err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, e := range ws.Drain(time.Second) {
		if isAdminStats(e) {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("AdminStats events = %d, want 1", n)
	}
}

func TestDashboardLive(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	api := testenv.StartAPI(t, env)
	ctx := context.Background()
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	plain := api.NewPlayer(t, "Plain", testenv.Verified())
	white := api.NewPlayer(t, "White")
	black := api.NewPlayer(t, "Black")
	queued := api.NewPlayer(t, "Queued", testenv.Verified())

	// authorization
	if _, err := plain.Staff.Stats.GetDashboard(ctx, connect.NewRequest(&monarchv1.GetDashboardRequest{})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player: %v", err)
	}
	if _, err := api.Guest().Staff.Stats.GetDashboard(ctx, connect.NewRequest(&monarchv1.GetDashboardRequest{})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("guest: %v", err)
	}

	room, err := white.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := black.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: room.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	if _, err := queued.Matchmaking.JoinQueue(ctx, connect.NewRequest(&monarchv1.JoinQueueRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}})); err != nil {
		t.Fatal(err)
	}
	queued.Dial(t)

	res, err := mod.Staff.Stats.GetDashboard(ctx, connect.NewRequest(&monarchv1.GetDashboardRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.ActiveGames != 1 || res.Msg.QueueLength != 1 || res.Msg.OnlineUsers < 1 {
		t.Fatalf("dashboard = %v", res.Msg)
	}
}

func TestTimeSeries(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	now := time.Date(2026, 3, 10, 5, 0, 0, 0, time.UTC) // 12:00 on 10 March in Vietnam
	clock := testenv.NewClock(now)
	env := testenv.New(t)
	api := testenv.StartAPI(t, env, testenv.WithClock(clock.Now))
	ctx := context.Background()
	mod := api.NewPlayer(t, "Mod")
	mod.SetRole(t, "moderator")
	a := api.NewPlayer(t, "Alice")
	b := api.NewPlayer(t, "Bobby")

	vnDay := func(d int) time.Time { return time.Date(2026, 3, d, 0, 0, 0, 0, time.FixedZone("VN", 7*3600)) }
	ts := func(s string) time.Time {
		v, err := time.Parse(time.RFC3339, s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	// 08 Mar 16:30Z = 23:30 VN on 8th; 08 Mar 23:30Z = 06:30 VN on 9th.
	mustExec(t, env, `UPDATE users SET created_at = $2 WHERE id = $1`, mod.ID, ts("2026-03-10T05:00:00Z"))
	mustExec(t, env, `UPDATE users SET created_at = $2 WHERE id = $1`, a.ID, ts("2026-03-08T23:30:00Z"))
	mustExec(t, env, `UPDATE users SET created_at = $2 WHERE id = $1`, b.ID, ts("2026-03-08T16:30:00Z"))

	for _, p := range []struct {
		delta  int64
		reason string
		at     string
	}{
		{50, "admin_adjust", "2026-03-08T23:30:00Z"},
		{100, "game_win", "2026-03-08T16:30:00Z"},
		{-30, "purchase", "2026-03-08T23:30:00Z"},
		{-20, "purchase", "2026-03-10T01:00:00Z"},
		{-5, "admin_adjust", "2026-03-10T01:00:00Z"},
	} {
		mustExec(t, env, `INSERT INTO point_transactions (id, user_id, delta, reason, created_at) VALUES ($1,$2,$3,$4,$5)`,
			uuid.New(), a.ID, p.delta, p.reason, ts(p.at))
	}

	// An annulled win (win on day 9, annul on day 10) is not points issued.
	for _, p := range []struct {
		delta  int64
		reason string
		at     string
	}{
		{70, "game_win", "2026-03-09T10:00:00Z"},
		{-70, "annul", "2026-03-10T01:00:00Z"},
	} {
		mustExec(t, env, `INSERT INTO point_transactions (id, user_id, delta, reason, ref, created_at) VALUES ($1,$2,$3,$4,'annulled-game',$5)`,
			uuid.New(), a.ID, p.delta, p.reason, ts(p.at))
	}

	// two finished games ended on VN day 9, one still active, one finished on day 10
	mkGame := func(endedAt string) {
		room, err := a.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
			TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}}))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := b.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: room.Msg.Game.Code})); err != nil {
			t.Fatal(err)
		}
		if endedAt != "" {
			mustExec(t, env, `UPDATE games SET status='finished', result='1-0', termination='resign', ended_at=$2 WHERE id=$1`,
				uuid.MustParse(room.Msg.Game.Id), ts(endedAt))
		}
		mustExec(t, env, `UPDATE users SET current_game_id = NULL WHERE id IN ($1,$2)`, a.ID, b.ID)
	}
	mkGame("2026-03-08T23:30:00Z")
	mkGame("2026-03-09T10:00:00Z")
	mkGame("2026-03-10T03:00:00Z")
	mkGame("")

	series := func(m monarchv1.StatsMetric, from, to time.Time) ([]*monarchv1.TimePoint, error) {
		res, err := mod.Staff.Stats.GetTimeSeries(ctx, connect.NewRequest(&monarchv1.GetTimeSeriesRequest{
			Metric: m, From: timestamppb.New(from), To: timestamppb.New(to)}))
		if err != nil {
			return nil, err
		}
		return res.Msg.Points, nil
	}
	check := func(name string, got []*monarchv1.TimePoint, want ...int64) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s: %d points, want %d: %v", name, len(got), len(want), got)
		}
		for i, w := range want {
			if got[i].Value != w {
				t.Fatalf("%s: day %d = %d, want %d (%v)", name, i, got[i].Value, w, got)
			}
			if d := vnDay(7 + i); !got[i].Day.AsTime().Equal(d) {
				t.Fatalf("%s: day %d = %v, want %v", name, i, got[i].Day.AsTime(), d)
			}
		}
	}
	from, to := vnDay(7), vnDay(10).Add(time.Hour)
	// days 7, 8, 9, 10
	pts, err := series(monarchv1.StatsMetric_STATS_METRIC_SIGNUPS, from, to)
	if err != nil {
		t.Fatal(err)
	}
	check("signups", pts, 0, 1, 1, 1)
	if pts, err = series(monarchv1.StatsMetric_STATS_METRIC_GAMES, from, to); err != nil {
		t.Fatal(err)
	}
	check("games", pts, 0, 0, 2, 1)
	if pts, err = series(monarchv1.StatsMetric_STATS_METRIC_POINTS_ISSUED, from, to); err != nil {
		t.Fatal(err)
	}
	check("issued", pts, 0, 100, 50, 0)
	if pts, err = series(monarchv1.StatsMetric_STATS_METRIC_POINTS_SPENT, from, to); err != nil {
		t.Fatal(err)
	}
	check("spent", pts, 0, 0, 30, 20)

	// default range: last 30 days ending today (VN)
	res, err := mod.Staff.Stats.GetTimeSeries(ctx, connect.NewRequest(&monarchv1.GetTimeSeriesRequest{
		Metric: monarchv1.StatsMetric_STATS_METRIC_SIGNUPS}))
	if err != nil {
		t.Fatal(err)
	}
	if n := len(res.Msg.Points); n != 30 {
		t.Fatalf("default range = %d points", n)
	}
	if last := res.Msg.Points[29]; !last.Day.AsTime().Equal(vnDay(10)) || last.Value != 1 {
		t.Fatalf("last default point = %v", last)
	}

	// limits: 366 days ok, 367 not; to before from; unspecified metric
	if _, err := series(monarchv1.StatsMetric_STATS_METRIC_SIGNUPS, vnDay(10).AddDate(0, 0, -365), vnDay(10)); err != nil {
		t.Fatalf("366 days: %v", err)
	}
	if _, err := series(monarchv1.StatsMetric_STATS_METRIC_SIGNUPS, vnDay(10).AddDate(0, 0, -366), vnDay(10)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("367 days: %v", err)
	}
	if _, err := series(monarchv1.StatsMetric_STATS_METRIC_SIGNUPS, vnDay(10), vnDay(9)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("to < from: %v", err)
	}
	if _, err := series(monarchv1.StatsMetric_STATS_METRIC_UNSPECIFIED, from, to); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("unspecified metric: %v", err)
	}

	// authorization
	if _, err := a.Staff.Stats.GetTimeSeries(ctx, connect.NewRequest(&monarchv1.GetTimeSeriesRequest{
		Metric: monarchv1.StatsMetric_STATS_METRIC_SIGNUPS})); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("player: %v", err)
	}
	if _, err := api.Guest().Staff.Stats.GetTimeSeries(ctx, connect.NewRequest(&monarchv1.GetTimeSeriesRequest{
		Metric: monarchv1.StatsMetric_STATS_METRIC_SIGNUPS})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("guest: %v", err)
	}
}

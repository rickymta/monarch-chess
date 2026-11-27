package system_test

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/structpb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func startAdmin(t *testing.T) (*testenv.API, *testenv.Player) {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	admin := api.NewPlayer(t, "SetAdmin")
	admin.SetRole(t, "admin")
	return api, admin
}

func val(t *testing.T, raw string) *structpb.Value {
	t.Helper()
	v := &structpb.Value{}
	if err := v.UnmarshalJSON([]byte(raw)); err != nil {
		t.Fatal(err)
	}
	return v
}

func upd(t *testing.T, p *testenv.Player, kv ...string) (*monarchv1.UpdateSettingsResponse, error) {
	t.Helper()
	req := &monarchv1.UpdateSettingsRequest{Reason: "test"}
	for i := 0; i < len(kv); i += 2 {
		req.Settings = append(req.Settings, &monarchv1.Setting{Key: kv[i], Value: val(t, kv[i+1])})
	}
	res, err := p.Staff.Settings.UpdateSettings(context.Background(), connect.NewRequest(req))
	if err != nil {
		return nil, err
	}
	return res.Msg, nil
}

func auditCount(t *testing.T, api *testenv.API, action string) int {
	t.Helper()
	var n int
	if err := api.Env.Pool.QueryRow(context.Background(),
		`SELECT count(*) FROM admin_audit_log WHERE action = $1`, action).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func settingValue(t *testing.T, p *testenv.Player, key string) (string, bool) {
	t.Helper()
	res, err := p.Staff.Settings.GetSettings(context.Background(), connect.NewRequest(&monarchv1.GetSettingsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range res.Msg.Settings {
		if s.Key == key {
			b, _ := s.Value.MarshalJSON()
			return string(b), true
		}
	}
	return "", false
}

func wantInvalid(t *testing.T, err error, key string) {
	t.Helper()
	if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), fmt.Sprintf(apperr.MsgSettingInvalidFmt, key)) {
		t.Fatalf("err = %v, want InvalidArgument for %q", err, key)
	}
}

func TestMaintenanceMessageRunes(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	ctx := context.Background()
	if err := api.App.System.SetMaintenance(ctx, true, strings.Repeat("ệ", 500), uuid.Nil); err != nil {
		t.Fatalf("500 runes: %v", err)
	}
	if err := api.App.System.SetMaintenance(ctx, true, strings.Repeat("ệ", 501), uuid.Nil); err == nil {
		t.Fatal("501 runes accepted")
	}
	if err := api.App.System.SetBanner(ctx, strings.Repeat("ệ", 500), uuid.Nil); err != nil {
		t.Fatalf("banner 500 runes: %v", err)
	}
}

func TestUpdateSettingsAtomicReject(t *testing.T) {
	api, admin := startAdmin(t)
	rewardItems := twoRewardOnly(t, api)
	bad := []struct{ name, key, raw string }{
		{"time control 0+0", "time_controls", `[{"initial_seconds":0,"increment_seconds":0}]`},
		{"duplicate time control", "time_controls", `[{"initial_seconds":60,"increment_seconds":0},{"initial_seconds":60,"increment_seconds":0}]`},
		{"duplicate level", "level_rewards", `[{"level":3,"item_id":"` + rewardItems[0] + `"},{"level":3,"item_id":"` + rewardItems[1] + `"}]`},
		{"item not reward_only", "level_rewards", `[{"level":3,"item_id":"` + firstItem(t, api) + `"}]`},
		{"null level rewards", "level_rewards", `null`},
		{"null season rewards", "season_rewards", `null`},
	}
	for _, c := range bad {
		t.Run(c.name, func(t *testing.T) {
			_, err := upd(t, admin, "win_points", "15", c.key, c.raw)
			wantInvalid(t, err, c.key)
			if v, _ := settingValue(t, admin, "win_points"); v != "10" {
				t.Fatalf("win_points = %s after rejected request, want 10", v)
			}
			var n int
			if err := api.Env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM settings`).Scan(&n); err != nil || n != 0 {
				t.Fatalf("settings rows = %d (%v), want 0", n, err)
			}
			if n := auditCount(t, api, "settings.update"); n != 0 {
				t.Fatalf("audit rows = %d, want 0", n)
			}
		})
	}
	for _, c := range []struct{ name, key, raw string }{
		{"unknown key", "nope", `1`},
		{"maintenance key", "maintenance", `{"enabled":true,"message":"x"}`},
		{"banner key", "announcement_banner", `"x"`},
		{"wrong type", "win_points", `"abc"`},
		{"fraction", "win_points", `1.5`},
	} {
		_, err := upd(t, admin, "xp_win", "40", c.key, c.raw)
		wantInvalid(t, err, c.key)
	}
	_, err := upd(t, admin, "win_points", "15", "win_points", "16")
	wantInvalid(t, err, "win_points")
	if v, _ := settingValue(t, admin, "xp_win"); v != "30" {
		t.Fatalf("xp_win = %s, want 30", v)
	}
}

func firstItem(t *testing.T, api *testenv.API) string {
	t.Helper()
	var id string
	if err := api.Env.Pool.QueryRow(context.Background(),
		`SELECT id FROM catalog_items WHERE NOT reward_only ORDER BY id LIMIT 1`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// twoRewardOnly marks two catalog items reward_only and returns their ids.
func twoRewardOnly(t *testing.T, api *testenv.API) [2]string {
	t.Helper()
	var ids [2]string
	rows, err := api.Env.Pool.Query(context.Background(),
		`UPDATE catalog_items SET reward_only = true WHERE id IN (SELECT id FROM catalog_items WHERE NOT reward_only ORDER BY id DESC LIMIT 2) RETURNING id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for i := 0; rows.Next(); i++ {
		if err := rows.Scan(&ids[i]); err != nil {
			t.Fatal(err)
		}
	}
	return ids
}

var seq atomic.Int32

func TestUpdateSettingsApplies(t *testing.T) {
	api, admin := startAdmin(t)
	ctx := context.Background()

	res, err := upd(t, admin, "win_points", "15", "xp_win", "30")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Settings) == 0 {
		t.Fatal("empty response")
	}
	// xp_win is unchanged: one audit row for win_points only.
	if n := auditCount(t, api, "settings.update"); n != 1 {
		t.Fatalf("audit rows = %d, want 1", n)
	}
	var before, after string
	if err := api.Env.Pool.QueryRow(ctx,
		`SELECT before::text, after::text FROM admin_audit_log WHERE action = 'settings.update' AND target_id = 'win_points' AND target_type = 'setting'`).Scan(&before, &after); err != nil {
		t.Fatal(err)
	}
	if before != "10" || after != "15" {
		t.Fatalf("audit before/after = %s/%s", before, after)
	}

	// Same value again is a no-op: OK, no audit.
	if _, err := upd(t, admin, "win_points", "15"); err != nil {
		t.Fatal(err)
	}
	if n := auditCount(t, api, "settings.update"); n != 1 {
		t.Fatalf("no-op wrote audit: %d", n)
	}

	// A multi-key change audits each changed key.
	if _, err := upd(t, admin, "xp_win", "35", "xp_draw", "25"); err != nil {
		t.Fatal(err)
	}
	if n := auditCount(t, api, "settings.update"); n != 3 {
		t.Fatalf("audit rows = %d, want 3", n)
	}

	// The next win pays 15 points.
	n := seq.Add(1)
	w := api.NewPlayer(t, fmt.Sprintf("setw%d", n))
	b := api.NewPlayer(t, fmt.Sprintf("setb%d", n))
	g, err := w.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Msg.Game.Code})); err != nil {
		t.Fatal(err)
	}
	plies := []string{
		"e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "d2d3", "f8c5", "b1c3", "d7d6",
		"c1g5", "h7h6", "g5h4", "c8g4", "e1g1", "e8g8", "h2h3", "g4h5", "a2a3", "a7a6",
	}
	for i, u := range plies {
		p := w
		if i%2 == 1 {
			p = b
		}
		if _, err := p.Game.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{GameId: g.Msg.Game.Id, Uci: u, ExpectedPly: uint32(i)})); err != nil {
			t.Fatalf("move %s: %v", u, err)
		}
	}
	me := func(p *testenv.Player) int64 {
		r, err := p.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg.Me.Points
	}
	start := me(b)
	if _, err := w.Game.Resign(ctx, connect.NewRequest(&monarchv1.ResignRequest{GameId: g.Msg.Game.Id})); err != nil {
		t.Fatal(err)
	}
	if got := me(b) - start; got != 15 {
		t.Fatalf("win paid %d points, want 15", got)
	}

	// Rewards must reference reward_only items.
	item := firstItem(t, api)
	if _, err := upd(t, admin, "level_rewards", `[{"level":3,"item_id":"`+item+`"}]`); err == nil {
		t.Fatal("non reward_only item accepted")
	}
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE catalog_items SET reward_only = true WHERE id = $1`, item); err != nil {
		t.Fatal(err)
	}
	if _, err := upd(t, admin, "level_rewards", `[{"level":3,"item_id":"`+item+`"}]`); err != nil {
		t.Fatalf("reward_only item rejected: %v", err)
	}
}

func TestAdminMaintenance(t *testing.T) {
	api, admin := startAdmin(t)
	ctx := context.Background()
	alice := api.NewPlayer(t, "Alice", testenv.Verified())
	ws := alice.Dial(t)

	res, err := admin.Staff.Settings.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{
		Enabled: true, Message: "Bảo trì 10 phút", Reason: "nâng cấp",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Msg.Status.Maintenance || res.Msg.Status.MaintenanceMessage != "Bảo trì 10 phút" {
		t.Fatalf("status = %v", res.Msg.Status)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetAnnouncement() != nil })
	if ev.Topic != "system" || !ev.GetAnnouncement().Maintenance || ev.GetAnnouncement().Message != "Bảo trì 10 phút" {
		t.Fatalf("announcement = %v topic %s", ev.GetAnnouncement(), ev.Topic)
	}
	_, err = alice.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{TimeControl: &monarchv1.TimeControl{InitialSeconds: 300}}))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), apperr.MsgMaintenance) {
		t.Fatalf("CreateRoom in maintenance: %v", err)
	}
	if n := auditCount(t, api, "system.maintenance"); n != 1 {
		t.Fatalf("maintenance audit rows = %d", n)
	}
	// Repeating the same state is a no-op.
	if _, err := admin.Staff.Settings.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{Enabled: true, Message: "Bảo trì 10 phút"})); err != nil {
		t.Fatal(err)
	}
	if n := auditCount(t, api, "system.maintenance"); n != 1 {
		t.Fatalf("no-op wrote audit: %d", n)
	}

	// Off without a message keeps the old one.
	res, err = admin.Staff.Settings.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{Enabled: false}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.Maintenance || res.Msg.Status.MaintenanceMessage != "Bảo trì 10 phút" {
		t.Fatalf("status after off = %v", res.Msg.Status)
	}
	if n := auditCount(t, api, "system.maintenance"); n != 2 {
		t.Fatalf("maintenance audit rows = %d", n)
	}

	bres, err := admin.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{Banner: "Giải đấu cuối tuần"}))
	if err != nil || bres.Msg.Status.Banner != "Giải đấu cuối tuần" {
		t.Fatalf("banner: %v %v", bres, err)
	}
	ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool {
		return e.GetAnnouncement().GetBanner() == "Giải đấu cuối tuần"
	})
	if n := auditCount(t, api, "system.banner"); n != 1 {
		t.Fatalf("banner audit rows = %d", n)
	}
	if _, err := admin.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{Banner: "Giải đấu cuối tuần"})); err != nil {
		t.Fatal(err)
	}
	if n := auditCount(t, api, "system.banner"); n != 1 {
		t.Fatalf("no-op banner wrote audit: %d", n)
	}
}

func TestGetSettingsOmitsSystemKeys(t *testing.T) {
	_, admin := startAdmin(t)
	res, err := admin.Staff.Settings.GetSettings(context.Background(), connect.NewRequest(&monarchv1.GetSettingsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	keys := make([]string, 0, len(res.Msg.Settings))
	for _, s := range res.Msg.Settings {
		keys = append(keys, s.Key)
	}
	for i, k := range keys {
		if k == "maintenance" || k == "announcement_banner" {
			t.Fatalf("system key %s returned", k)
		}
		if i > 0 && keys[i-1] >= k {
			t.Fatalf("not sorted: %v", keys)
		}
	}
	if v, ok := settingValue(t, admin, "win_points"); !ok || v != "10" {
		t.Fatalf("win_points = %q %v", v, ok)
	}
	if v, ok := settingValue(t, admin, "level_rewards"); !ok || v != "[]" {
		t.Fatalf("level_rewards = %q %v", v, ok)
	}
}

func TestAdminSettingsAuthz(t *testing.T) {
	api, admin := startAdmin(t)
	ctx := context.Background()
	type rpc func(p *testenv.Player) error
	rpcs := map[string]rpc{
		"GetSettings": func(p *testenv.Player) error {
			_, err := p.Staff.Settings.GetSettings(ctx, connect.NewRequest(&monarchv1.GetSettingsRequest{}))
			return err
		},
		"UpdateSettings": func(p *testenv.Player) error {
			_, err := upd(t, p, "win_points", "10")
			return err
		},
		"SetMaintenance": func(p *testenv.Player) error {
			_, err := p.Staff.Settings.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{}))
			return err
		},
		"SetBanner": func(p *testenv.Player) error {
			_, err := p.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{}))
			return err
		},
	}
	player := api.NewPlayer(t, "SetPlayer")
	mod := api.NewPlayer(t, "SetMod")
	mod.SetRole(t, "moderator")
	guest := &testenv.Player{Staff: api.Guest().Staff}
	for name, call := range rpcs {
		if code := connect.CodeOf(call(guest)); code != connect.CodeUnauthenticated {
			t.Errorf("%s guest: %v", name, code)
		}
		if err := call(player); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s player: %v", name, err)
		}
		if err := call(mod); connect.CodeOf(err) != connect.CodePermissionDenied {
			t.Errorf("%s moderator: %v", name, err)
		}
		if err := call(admin); err != nil {
			t.Errorf("%s admin: %v", name, err)
		}
	}
}

// A change made behind this process's back (CLI, another replica) must not be
// hidden by the settings cache.
func TestAdminMaintenanceIgnoresStaleCache(t *testing.T) {
	api, admin := startAdmin(t)
	ctx := context.Background()
	ws := api.NewPlayer(t, "Watcher").Dial(t)

	// Warm the cache with maintenance off.
	if res, err := api.Guest().System.GetSystemStatus(ctx, connect.NewRequest(&monarchv1.GetSystemStatusRequest{})); err != nil || res.Msg.Maintenance {
		t.Fatalf("warm: %v %v", res, err)
	}
	if _, err := api.Env.Pool.Exec(ctx, `INSERT INTO settings (key, value, updated_at) VALUES
		('maintenance', '{"enabled":true,"message":"từ CLI"}', now()),
		('announcement_banner', '"banner cũ"', now())`); err != nil {
		t.Fatal(err)
	}

	res, err := admin.Staff.Settings.SetMaintenance(ctx, connect.NewRequest(&monarchv1.SetMaintenanceRequest{Enabled: false}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.Maintenance || res.Msg.Status.MaintenanceMessage != "từ CLI" {
		t.Fatalf("status = %v, want off with kept message", res.Msg.Status)
	}
	ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool {
		return e.GetAnnouncement() != nil && !e.GetAnnouncement().Maintenance
	})
	var before string
	if err := api.Env.Pool.QueryRow(ctx,
		`SELECT before::text FROM admin_audit_log WHERE action = 'system.maintenance'`).Scan(&before); err != nil {
		t.Fatalf("audit row: %v", err)
	}
	if !strings.Contains(before, `"enabled": true`) {
		t.Fatalf("audit before = %s", before)
	}

	// Same for the banner: the DB holds "banner cũ", the cache does not know.
	api.App.Settings.Invalidate()
	if _, err := api.Guest().System.GetSystemStatus(ctx, connect.NewRequest(&monarchv1.GetSystemStatusRequest{})); err != nil {
		t.Fatal(err)
	}
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE settings SET value = '"banner mới"' WHERE key = 'announcement_banner'`); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{Banner: "banner mới"})); err != nil {
		t.Fatal(err)
	}
	// Row already holds the requested value: no-op, no audit.
	if n := auditCount(t, api, "system.banner"); n != 0 {
		t.Fatalf("banner audit rows = %d, want 0", n)
	}
	if _, err := api.Env.Pool.Exec(ctx, `UPDATE settings SET value = '"banner khác"' WHERE key = 'announcement_banner'`); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Staff.Settings.SetBanner(ctx, connect.NewRequest(&monarchv1.SetBannerRequest{Banner: "banner mới"})); err != nil {
		t.Fatal(err)
	}
	var bb string
	if err := api.Env.Pool.QueryRow(ctx, `SELECT before::text FROM admin_audit_log WHERE action = 'system.banner'`).Scan(&bb); err != nil || !strings.Contains(bb, "banner khác") {
		t.Fatalf("banner audit before = %s (%v)", bb, err)
	}
}

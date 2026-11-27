package shop_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func staffAdmin(t *testing.T, a *testenv.API, name, role string) *testenv.Player {
	t.Helper()
	p := a.NewPlayer(t, name)
	p.SetRole(t, role)
	return p
}

func adminItems(t *testing.T, p *testenv.Player) []*monarchv1.CatalogItem {
	t.Helper()
	res, err := p.Staff.Catalog.ListItems(context.Background(), connect.NewRequest(&monarchv1.ListItemsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Items
}

func TestAdminCatalog(t *testing.T) {
	a := start(t)
	ctx := context.Background()
	admin := staffAdmin(t, a, "CatAdmin", "admin")
	buyer1 := a.NewPlayer(t, "CatBuyer1")
	buyer2 := a.NewPlayer(t, "CatBuyer2")

	t.Run("list includes reward-only and disabled", func(t *testing.T) {
		// no seeded item is reward-only: make one hidden from the shop.
		hidden := priced(t, catalog(t, buyer1), monarchv1.CatalogKind_CATALOG_KIND_BOARD, 0)
		if _, err := a.Env.Pool.Exec(ctx, `UPDATE catalog_items SET reward_only = true, enabled = false WHERE id = $1`, hidden.Id); err != nil {
			t.Fatal(err)
		}
		all := adminItems(t, admin)
		reward := false
		for _, it := range all {
			if it.Id == hidden.Id {
				reward = it.RewardOnly && !it.Enabled
			}
		}
		if !reward {
			t.Fatalf("hidden reward-only item %s missing from admin list", hidden.Id)
		}
		if len(all) <= len(catalog(t, buyer1)) {
			t.Fatalf("admin list %d not larger than player catalog %d", len(all), len(catalog(t, buyer1)))
		}
		for i := 1; i < len(all); i++ {
			p, c := all[i-1], all[i]
			if p.Kind == c.Kind && (p.SortOrder > c.SortOrder || (p.SortOrder == c.SortOrder && p.Id > c.Id)) {
				t.Fatalf("not sorted at %d: %v then %v", i, p, c)
			}
		}
	})

	item := priced(t, catalog(t, buyer1), monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D, 0)

	t.Run("update price visible to players and audited", func(t *testing.T) {
		res, err := admin.Staff.Catalog.UpdateItem(ctx, connect.NewRequest(&monarchv1.UpdateItemRequest{
			ItemId: item.Id, Name: "Renamed", Price: item.Price + 7, Enabled: true, SortOrder: item.SortOrder, Reason: "test",
		}))
		if err != nil {
			t.Fatal(err)
		}
		if res.Msg.Item.Price != item.Price+7 || res.Msg.Item.Name != "Renamed" {
			t.Fatalf("response = %v", res.Msg.Item)
		}
		found := false
		for _, it := range catalog(t, buyer1) {
			if it.Id == item.Id {
				found = true
				if it.Price != item.Price+7 || it.Name != "Renamed" {
					t.Fatalf("player sees %v", it)
				}
			}
		}
		if !found {
			t.Fatal("updated item missing from player catalog")
		}
		var n int
		if err := a.Env.Pool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='catalog.update' AND target_type='catalog_item' AND target_id=$1 AND actor_id=$2 AND before ? 'sort_order' AND after ? 'enabled'`, item.Id, admin.ID).Scan(&n); err != nil || n != 1 {
			t.Fatalf("audit rows = %d (%v)", n, err)
		}
	})

	t.Run("no-op update writes no audit", func(t *testing.T) {
		auditCount := func() int {
			var n int
			if err := a.Env.Pool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='catalog.update' AND target_id=$1`, item.Id).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n
		}
		before := auditCount()
		// name differs only by surrounding whitespace: trimmed, so a no-op
		res, err := admin.Staff.Catalog.UpdateItem(ctx, connect.NewRequest(&monarchv1.UpdateItemRequest{
			ItemId: item.Id, Name: "  Renamed ", Price: item.Price + 7, Enabled: true, SortOrder: item.SortOrder,
		}))
		if err != nil {
			t.Fatal(err)
		}
		if res.Msg.Item.Name != "Renamed" || res.Msg.Item.Price != item.Price+7 {
			t.Fatalf("response = %v", res.Msg.Item)
		}
		if got := auditCount(); got != before || got != 1 {
			t.Fatalf("audit rows = %d, want %d (and 1)", got, before)
		}
	})

	t.Run("validation", func(t *testing.T) {
		long := make([]byte, 65)
		for i := range long {
			long[i] = 'a'
		}
		for name, r := range map[string]*monarchv1.UpdateItemRequest{
			"price too high": {ItemId: item.Id, Name: "x", Price: 1000001},
			"sort too high":  {ItemId: item.Id, Name: "x", SortOrder: 10001},
			"empty name":     {ItemId: item.Id, Name: ""},
			"long name":      {ItemId: item.Id, Name: string(long)},
			"blank name":     {ItemId: item.Id, Name: "   "},
		} {
			_, err := admin.Staff.Catalog.UpdateItem(ctx, connect.NewRequest(r))
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Errorf("%s: %v", name, err)
			}
		}
		_, err := admin.Staff.Catalog.UpdateItem(ctx, connect.NewRequest(&monarchv1.UpdateItemRequest{ItemId: item.Id, Name: "   "}))
		wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	})

	t.Run("unknown item", func(t *testing.T) {
		_, err := admin.Staff.Catalog.UpdateItem(ctx, connect.NewRequest(&monarchv1.UpdateItemRequest{ItemId: "nope", Name: "x", Enabled: true}))
		wantCode(t, err, connect.CodeNotFound, apperr.MsgItemNotFound)
	})

	t.Run("cannot disable default", func(t *testing.T) {
		var def *monarchv1.CatalogItem
		for _, it := range adminItems(t, admin) {
			if it.IsDefault {
				def = it
				break
			}
		}
		_, err := admin.Staff.Catalog.UpdateItem(ctx, connect.NewRequest(&monarchv1.UpdateItemRequest{
			ItemId: def.Id, Name: def.Name, Price: def.Price, Enabled: false, SortOrder: def.SortOrder,
		}))
		wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgDefaultItemRequired)
	})

	t.Run("sales stats", func(t *testing.T) {
		// the price is now item.Price+7
		price := item.Price + 7
		buyer1.Grant(t, price)
		buyer2.Grant(t, price)
		for _, b := range []*testenv.Player{buyer1, buyer2} {
			if _, err := b.Shop.Buy(ctx, connect.NewRequest(&monarchv1.BuyRequest{ItemId: item.Id})); err != nil {
				t.Fatal(err)
			}
		}
		// a revoked purchase still counts; a reward grant never does
		if _, err := a.Env.Pool.Exec(ctx, `UPDATE item_grants SET revoked_at = now() WHERE user_id = $1 AND item_id = $2 AND source = 'purchase'`, buyer1.ID, item.Id); err != nil {
			t.Fatal(err)
		}
		if _, err := a.Env.Pool.Exec(ctx, `INSERT INTO item_grants (id, user_id, item_id, source, ref, price, granted_at) VALUES (gen_random_uuid(), $1, $2, 'reward', 'test', 0, now())`, admin.ID, item.Id); err != nil {
			t.Fatal(err)
		}
		res, err := admin.Staff.Catalog.GetSalesStats(ctx, connect.NewRequest(&monarchv1.GetSalesStatsRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		var found bool
		for _, s := range res.Msg.Items {
			if s.ItemId == item.Id {
				found = true
				if s.Purchases != 2 || s.PointsSpent != 2*price || s.Name != "Renamed" {
					t.Fatalf("sales = %v", s)
				}
			}
		}
		if !found {
			t.Fatal("item missing from sales stats")
		}
	})

	t.Run("authz", func(t *testing.T) {
		mod := staffAdmin(t, a, "CatMod", "moderator")
		player := a.NewPlayer(t, "CatPlayer")
		guest := a.Guest()
		upd := &monarchv1.UpdateItemRequest{ItemId: item.Id, Name: "x", Enabled: true}
		for name, call := range map[string]func(c *testenv.StaffClients) error{
			"list": func(c *testenv.StaffClients) error {
				_, err := c.Catalog.ListItems(ctx, connect.NewRequest(&monarchv1.ListItemsRequest{}))
				return err
			},
			"update": func(c *testenv.StaffClients) error {
				_, err := c.Catalog.UpdateItem(ctx, connect.NewRequest(upd))
				return err
			},
			"stats": func(c *testenv.StaffClients) error {
				_, err := c.Catalog.GetSalesStats(ctx, connect.NewRequest(&monarchv1.GetSalesStatsRequest{}))
				return err
			},
		} {
			if err := call(&guest.Staff); connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Errorf("%s guest: %v", name, err)
			}
			if err := call(&player.Staff); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Errorf("%s player: %v", name, err)
			}
			if err := call(&mod.Staff); connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Errorf("%s moderator: %v", name, err)
			}
		}
	})
}

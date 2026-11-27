package shop_test

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

func start(t *testing.T) *testenv.API {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	return testenv.StartAPI(t, testenv.New(t))
}

func catalog(t *testing.T, p *testenv.Player) []*monarchv1.CatalogItem {
	t.Helper()
	res, err := p.Shop.ListCatalog(context.Background(), connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Items
}

// priced returns the first buyable priced item of a kind (skipping the first
// n matches).
func priced(t *testing.T, items []*monarchv1.CatalogItem, kind monarchv1.CatalogKind, skip int) *monarchv1.CatalogItem {
	t.Helper()
	for _, it := range items {
		if it.Kind == kind && it.Price > 0 && !it.IsDefault && !it.RewardOnly {
			if skip == 0 {
				return it
			}
			skip--
		}
	}
	t.Fatalf("no priced item for kind %v", kind)
	return nil
}

func wantCode(t *testing.T, err error, code connect.Code, msg string) {
	t.Helper()
	if connect.CodeOf(err) != code {
		t.Fatalf("code = %v (%v), want %v", connect.CodeOf(err), err, code)
	}
	if msg != "" && !strings.Contains(err.Error(), msg) {
		t.Fatalf("err = %q, want %q", err, msg)
	}
}

type originRT struct{}

func (originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", testenv.BrowserOrigin)
	return http.DefaultTransport.RoundTrip(r)
}

func TestListCatalogGuestAndOwned(t *testing.T) {
	a := start(t)
	p := a.NewPlayer(t, "Lister")
	// a guest has no session cookie
	anon := monarchv1connect.NewShopServiceClient(&http.Client{Transport: originRT{}}, a.URL)
	res, err := anon.ListCatalog(context.Background(), connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	rank := map[monarchv1.CatalogKind]int{
		monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D: 1,
		monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D: 2,
		monarchv1.CatalogKind_CATALOG_KIND_BOARD:     3,
	}
	prev := res.Msg.Items[0]
	for i, it := range res.Msg.Items {
		if it.Owned {
			t.Fatalf("guest owns %s", it.Id)
		}
		if i == 0 {
			continue
		}
		if rank[it.Kind] < rank[prev.Kind] || (it.Kind == prev.Kind && it.SortOrder < prev.SortOrder) {
			t.Fatalf("order broken: %s after %s", it.Id, prev.Id)
		}
		prev = it
	}
	defaults := 0
	for _, it := range catalog(t, p) {
		if it.IsDefault {
			defaults++
			if !it.Owned {
				t.Fatalf("default %s not owned", it.Id)
			}
		} else if it.Owned {
			t.Fatalf("%s owned without purchase", it.Id)
		}
	}
	if defaults != 3 {
		t.Fatalf("defaults = %d, want 3", defaults)
	}
}

func TestBuyFlow(t *testing.T) {
	a := start(t)
	p := a.NewPlayer(t, "Buyer")
	p.Grant(t, 50)
	ws := p.Dial(t)
	item := priced(t, catalog(t, p), monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D, 0)
	price := item.Price
	res, err := p.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: item.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Balance != 50-price || !res.Msg.Item.Owned {
		t.Fatalf("buy = %v", res.Msg)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetPointsChanged() != nil })
	pc := ev.GetPointsChanged()
	if pc.Balance != 50-price || pc.Delta != -price || pc.Reason != "purchase" {
		t.Fatalf("event = %v", pc)
	}
	for _, it := range catalog(t, p) {
		if it.Id == item.Id && !it.Owned {
			t.Fatal("item not owned in catalog")
		}
	}
	h, err := p.Shop.GetPointHistory(context.Background(), connect.NewRequest(&monarchv1.GetPointHistoryRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if h.Msg.Balance != 50-price || len(h.Msg.Transactions) != 2 || h.Msg.Page.Total != 2 ||
		h.Msg.Page.Page != 1 || h.Msg.Page.PageSize != 20 {
		t.Fatalf("history = %v", h.Msg)
	}
	first := h.Msg.Transactions[0]
	if first.Delta != -price || first.Reason != "purchase" || first.Ref != item.Id {
		t.Fatalf("latest = %v", first)
	}
	h2, err := p.Shop.GetPointHistory(context.Background(), connect.NewRequest(&monarchv1.GetPointHistoryRequest{
		Page: &monarchv1.PageRequest{Page: 2, PageSize: 1},
	}))
	if err != nil || len(h2.Msg.Transactions) != 1 || h2.Msg.Transactions[0].Delta != 50 {
		t.Fatalf("page 2 = %v, %v", h2, err)
	}
}

func TestBuyErrors(t *testing.T) {
	a := start(t)
	p := a.NewPlayer(t, "Errs")
	items := catalog(t, p)
	item := priced(t, items, monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D, 0)
	buy := func(id string) error {
		_, err := p.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: id}))
		return err
	}
	rows := func() int {
		var n int
		if err := a.Env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM point_transactions WHERE reason='purchase'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	wantCode(t, buy(item.Id), connect.CodeFailedPrecondition, apperr.MsgNotEnoughPoints)
	if rows() != 0 {
		t.Fatal("ledger row written on failure")
	}
	p.Grant(t, 200)
	if err := buy(item.Id); err != nil {
		t.Fatal(err)
	}
	wantCode(t, buy(item.Id), connect.CodeAlreadyExists, apperr.MsgItemOwned)
	for _, it := range items {
		if it.IsDefault {
			wantCode(t, buy(it.Id), connect.CodeAlreadyExists, apperr.MsgItemOwned)
			break
		}
	}
	wantCode(t, buy("nope"), connect.CodeNotFound, apperr.MsgItemNotFound)
	other := priced(t, items, monarchv1.CatalogKind_CATALOG_KIND_BOARD, 0)
	if _, err := a.Env.Pool.Exec(context.Background(), `UPDATE catalog_items SET enabled=false WHERE id=$1`, other.Id); err != nil {
		t.Fatal(err)
	}
	wantCode(t, buy(other.Id), connect.CodeNotFound, apperr.MsgItemNotFound)
}

func TestBuyConcurrent(t *testing.T) {
	a := start(t)
	p := a.NewPlayer(t, "Racer")
	items := catalog(t, p)
	ia := priced(t, items, monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D, 0)
	ib := priced(t, items, monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D, 0)
	p.Grant(t, int64(ia.Price))
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i, id := range []string{ia.Id, ib.Id} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = p.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: id}))
		}()
	}
	wg.Wait()
	ok := 0
	for _, e := range errs {
		if e == nil {
			ok++
		}
	}
	if ok != 1 {
		t.Fatalf("successes = %d (%v), want 1", ok, errs)
	}
	var bal int64
	var grants int
	ctx := context.Background()
	_ = a.Env.Pool.QueryRow(ctx, `SELECT points FROM users WHERE id=$1`, p.ID).Scan(&bal)
	_ = a.Env.Pool.QueryRow(ctx, `SELECT count(*) FROM item_grants WHERE user_id=$1 AND source='purchase'`, p.ID).Scan(&grants)
	if bal < 0 || grants != 1 {
		t.Fatalf("balance=%d grants=%d", bal, grants)
	}
}

func TestBuyRewardOnly(t *testing.T) {
	a := start(t)
	p := a.NewPlayer(t, "Rewarded")
	p.Grant(t, 100)
	item := priced(t, catalog(t, p), monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D, 0)
	if _, err := a.Env.Pool.Exec(context.Background(), `UPDATE catalog_items SET reward_only=true WHERE id=$1`, item.Id); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, it := range catalog(t, p) {
		if it.Id == item.Id {
			found = it.RewardOnly
		}
	}
	if !found {
		t.Fatal("reward_only item missing or unflagged in catalog")
	}
	_, err := p.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: item.Id}))
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgRewardOnly)
	var bal int64
	_ = a.Env.Pool.QueryRow(context.Background(), `SELECT points FROM users WHERE id=$1`, p.ID).Scan(&bal)
	if bal != 100 {
		t.Fatalf("balance = %d", bal)
	}
}

func TestBuyFreeItem(t *testing.T) {
	a := start(t)
	p := a.NewPlayer(t, "Freebie")
	var free *monarchv1.CatalogItem
	for _, it := range catalog(t, p) {
		if it.Price == 0 && !it.IsDefault && !it.RewardOnly {
			free = it
			break
		}
	}
	if free == nil {
		t.Fatal("no free non-default item in catalog")
	}
	p.Grant(t, 7)
	res, err := p.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: free.Id}))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Msg.Item.Owned || res.Msg.Balance != 7 {
		t.Fatalf("buy = %v", res.Msg)
	}
	var n int
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM point_transactions WHERE user_id=$1 AND reason='purchase'`, p.ID).Scan(&n); err != nil || n != 0 {
		t.Fatalf("purchase ledger rows = %d, %v", n, err)
	}
	_, err = p.Shop.Buy(context.Background(), connect.NewRequest(&monarchv1.BuyRequest{ItemId: free.Id}))
	wantCode(t, err, connect.CodeAlreadyExists, apperr.MsgItemOwned)
}

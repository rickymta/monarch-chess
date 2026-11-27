package account_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/testenv"
)

type originRT struct{}

func (originRT) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Origin", testenv.BrowserOrigin)
	return http.DefaultTransport.RoundTrip(r)
}

func clients(a *testenv.API, hc *http.Client) (monarchv1connect.AuthServiceClient, monarchv1connect.AccountServiceClient) {
	c := &http.Client{Jar: hc.Jar, Transport: originRT{}}
	return monarchv1connect.NewAuthServiceClient(c, a.URL), monarchv1connect.NewAccountServiceClient(c, a.URL)
}

func register(t *testing.T, auth monarchv1connect.AuthServiceClient, email, name string) string {
	t.Helper()
	res, err := auth.Register(context.Background(), connect.NewRequest(&monarchv1.RegisterRequest{
		Email: email, Password: "correct horse", DisplayName: name,
	}))
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	return res.Msg.User.Id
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

func start(t *testing.T) (*testenv.API, monarchv1connect.AuthServiceClient, monarchv1connect.AccountServiceClient) {
	t.Helper()
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t))
	au, ac := clients(a, a.HTTP)
	return a, au, ac
}

func TestGetMe(t *testing.T) {
	_, au, ac := start(t)
	register(t, au, "me@example.com", "Meee")
	res, err := ac.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	me := res.Msg.Me
	if me.EmailVerified || me.User.Role != monarchv1.Role_ROLE_PLAYER || me.User.Avatar != "pawn" ||
		me.Email != "me@example.com" || me.User.DisplayName != "Meee" || me.CreatedAt == nil || len(me.Ratings) != 3 {
		t.Fatalf("me = %v", me)
	}
}

func TestUpdateProfile(t *testing.T) {
	a, au, ac := start(t)
	register(t, au, "a@example.com", "Alpha")
	au2, _ := clients(a, a.NewClient())
	register(t, au2, "b@example.com", "Bravo")

	res, err := ac.UpdateProfile(context.Background(), connect.NewRequest(&monarchv1.UpdateProfileRequest{DisplayName: "Vua Cờ"}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Me.User.DisplayName != "Vua Cờ" || res.Msg.Me.User.Avatar != "pawn" {
		t.Fatalf("me = %v", res.Msg.Me)
	}
	_, err = ac.UpdateProfile(context.Background(), connect.NewRequest(&monarchv1.UpdateProfileRequest{DisplayName: "Bravo"}))
	wantCode(t, err, connect.CodeAlreadyExists, "Tên hiển thị đã có người dùng.")
	_, err = ac.UpdateProfile(context.Background(), connect.NewRequest(&monarchv1.UpdateProfileRequest{Avatar: "dragon"}))
	wantCode(t, err, connect.CodeInvalidArgument, "")
	res, err = ac.UpdateProfile(context.Background(), connect.NewRequest(&monarchv1.UpdateProfileRequest{Avatar: "queen"}))
	if err != nil || res.Msg.Me.User.Avatar != "queen" || res.Msg.Me.User.DisplayName != "Vua Cờ" {
		t.Fatalf("avatar update: %v %v", res, err)
	}
}

func TestGetPublicProfileHidesEmail(t *testing.T) {
	a, au, _ := start(t)
	id := register(t, au, "secret@example.com", "Public")
	// no login: the procedure is public
	anon := monarchv1connect.NewAccountServiceClient(&http.Client{Transport: originRT{}}, a.URL)
	res, err := anon.GetPublicProfile(context.Background(), connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: id}))
	if err != nil {
		t.Fatal(err)
	}
	js, _ := protojson.Marshal(res.Msg)
	if strings.Contains(string(js), "secret@example.com") {
		t.Fatalf("email leaked: %s", js)
	}
	if res.Msg.Profile.User.DisplayName != "Public" {
		t.Fatalf("profile = %v", res.Msg.Profile)
	}
	for _, bad := range []string{"not-a-uuid", "0190f0a0-0000-7000-8000-000000000000"} {
		_, err = anon.GetPublicProfile(context.Background(), connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: bad}))
		wantCode(t, err, connect.CodeNotFound, "Không tìm thấy người chơi.")
	}
}

func catalogOf(t *testing.T, p *testenv.Player) []*monarchv1.CatalogItem {
	t.Helper()
	res, err := p.Shop.ListCatalog(context.Background(), connect.NewRequest(&monarchv1.ListCatalogRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Items
}

func firstOf(t *testing.T, items []*monarchv1.CatalogItem, kind monarchv1.CatalogKind, def bool) *monarchv1.CatalogItem {
	t.Helper()
	for _, it := range items {
		if it.Kind == kind && it.IsDefault == def && (def || it.Price > 0) {
			return it
		}
	}
	t.Fatalf("no item kind=%v default=%v", kind, def)
	return nil
}

func TestSetLoadout(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t))
	p := a.NewPlayer(t, "Dresser")
	ctx := context.Background()
	items := catalogOf(t, p)
	k3, k2 := monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D, monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D
	def3 := firstOf(t, items, k3, true)
	item3 := firstOf(t, items, k3, false)
	item2 := firstOf(t, items, k2, false)

	_, err := p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{Pieces_3D: item3.Id}}))
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgItemNotOwned)
	_, err = p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{Pieces_3D: item2.Id}}))
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgItemWrongKind)

	p.Grant(t, 100)
	if _, err := p.Shop.Buy(ctx, connect.NewRequest(&monarchv1.BuyRequest{ItemId: item3.Id})); err != nil {
		t.Fatal(err)
	}
	res, err := p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{Pieces_3D: item3.Id}}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Me.Loadout.Pieces_3D != item3.Id {
		t.Fatalf("loadout = %v", res.Msg.Me.Loadout)
	}
	me, err := p.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil || me.Msg.Me.Loadout.Pieces_3D != item3.Id ||
		me.Msg.Me.Loadout.Pieces_2D != firstOf(t, items, k2, true).Id {
		t.Fatalf("GetMe loadout = %v, %v", me, err)
	}
	// an owned item stays usable after it is disabled
	if _, err := a.Env.Pool.Exec(ctx, `UPDATE catalog_items SET enabled=false WHERE id=$1`, item3.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{Pieces_3D: item3.Id}})); err != nil {
		t.Fatalf("disabled but owned: %v", err)
	}
	// empty goes back to the default
	if _, err := p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: &monarchv1.Loadout{}})); err != nil {
		t.Fatal(err)
	}
	me, _ = p.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if me.Msg.Me.Loadout.Pieces_3D != def3.Id {
		t.Fatalf("loadout = %v, want default %s", me.Msg.Me.Loadout, def3.Id)
	}
}

func TestGetMeRatingsAndActiveGame(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t))
	p := a.NewPlayer(t, "Fresh")
	res, err := p.Account.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	me := res.Msg.Me
	if me.ActiveGameId != "" || len(me.Ratings) != 3 {
		t.Fatalf("me = %v", me)
	}
	want := []monarchv1.RatingCategory{monarchv1.RatingCategory_RATING_CATEGORY_BULLET, monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, monarchv1.RatingCategory_RATING_CATEGORY_RAPID}
	for i, r := range me.Ratings {
		if r.Category != want[i] || r.Rating != 1200 || r.Games != 0 {
			t.Fatalf("rating %d = %v", i, r)
		}
	}
}

func publicProfile(t *testing.T, c monarchv1connect.AccountServiceClient, id string) *monarchv1.PublicProfile {
	t.Helper()
	res, err := c.GetPublicProfile(context.Background(), connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: id}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.Profile
}

func TestPublicProfileNewPlayer(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t))
	p := a.NewPlayer(t, "Newbie")
	prof := publicProfile(t, p.Account, p.ID.String())
	if len(prof.Ratings) != 3 || prof.GamesPlayed != 0 {
		t.Fatalf("profile = %v", prof)
	}
	want := []monarchv1.RatingCategory{monarchv1.RatingCategory_RATING_CATEGORY_BULLET, monarchv1.RatingCategory_RATING_CATEGORY_BLITZ, monarchv1.RatingCategory_RATING_CATEGORY_RAPID}
	for i, r := range prof.Ratings {
		if r.Category != want[i] || r.Rating != 1200 || r.Games != 0 {
			t.Fatalf("rating %d = %v", i, r)
		}
	}
}

func TestPublicProfileAfterRatedGame(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	ctx := context.Background()
	a := testenv.StartAPI(t, testenv.New(t))
	w := a.NewPlayer(t, "Whitey", testenv.Verified())
	b := a.NewPlayer(t, "Blacky", testenv.Verified())
	cr, err := w.Game.CreateRoom(ctx, connect.NewRequest(&monarchv1.CreateRoomRequest{
		TimeControl: &monarchv1.TimeControl{InitialSeconds: 180}, Rated: true, PreferredColor: monarchv1.Color_COLOR_WHITE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	g := cr.Msg.Game
	if _, err := b.Game.JoinRoom(ctx, connect.NewRequest(&monarchv1.JoinRoomRequest{Code: g.Code})); err != nil {
		t.Fatal(err)
	}
	for i, m := range []struct {
		p   *testenv.Player
		uci string
	}{{w, "f2f3"}, {b, "e7e5"}, {w, "g2g4"}, {b, "d8h4"}} {
		if _, err := m.p.Game.MakeMove(ctx, connect.NewRequest(&monarchv1.MakeMoveRequest{GameId: g.Id, Uci: m.uci, ExpectedPly: uint32(i)})); err != nil {
			t.Fatalf("move %s: %v", m.uci, err)
		}
	}
	guest := monarchv1connect.NewAccountServiceClient(a.Guest().HTTP, a.URL)
	for _, c := range []monarchv1connect.AccountServiceClient{w.Account, guest} {
		prof := publicProfile(t, c, b.ID.String())
		if prof.GamesPlayed != 1 || len(prof.Ratings) != 3 {
			t.Fatalf("profile = %v", prof)
		}
		blitz := prof.Ratings[1]
		if blitz.Category != monarchv1.RatingCategory_RATING_CATEGORY_BLITZ || blitz.Rating == 1200 || blitz.Games != 1 {
			t.Fatalf("blitz = %v", blitz)
		}
	}
}

func TestSetLoadoutChatKinds(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	a := testenv.StartAPI(t, testenv.New(t))
	p := a.NewPlayer(t, "Dresser")
	ctx := context.Background()
	for _, q := range []string{
		`INSERT INTO catalog_items(id, kind, name, price, sort_order, is_default) VALUES
			('cf-default','chat_frame','Mặc định',0,1,true), ('cf-gold','chat_frame','Vàng',50,2,false),
			('np-default','nameplate','Mặc định',0,1,true), ('np-royal','nameplate','Hoàng gia',50,2,false)`,
	} {
		if _, err := a.Env.Pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	setLoadout := func(l *monarchv1.Loadout) (*monarchv1.Me, error) {
		res, err := p.Account.SetLoadout(ctx, connect.NewRequest(&monarchv1.SetLoadoutRequest{Loadout: l}))
		if err != nil {
			return nil, err
		}
		return res.Msg.Me, nil
	}

	// defaults are resolved for the new slots
	me, err := p.Account.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil || me.Msg.Me.Loadout.ChatFrame != "cf-default" || me.Msg.Me.Loadout.Nameplate != "np-default" {
		t.Fatalf("default loadout = %v, %v", me, err)
	}
	// not owned, wrong kind, unknown
	_, err = setLoadout(&monarchv1.Loadout{ChatFrame: "cf-gold"})
	wantCode(t, err, connect.CodeFailedPrecondition, apperr.MsgItemNotOwned)
	_, err = setLoadout(&monarchv1.Loadout{ChatFrame: "np-default"})
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgItemWrongKind)
	_, err = setLoadout(&monarchv1.Loadout{Nameplate: "cf-default"})
	wantCode(t, err, connect.CodeInvalidArgument, apperr.MsgItemWrongKind)
	_, err = setLoadout(&monarchv1.Loadout{Nameplate: "nope"})
	wantCode(t, err, connect.CodeNotFound, apperr.MsgItemNotFound)

	// buy both, equip both
	p.Grant(t, 200)
	for _, id := range []string{"cf-gold", "np-royal"} {
		if _, err := p.Shop.Buy(ctx, connect.NewRequest(&monarchv1.BuyRequest{ItemId: id})); err != nil {
			t.Fatal(err)
		}
	}
	m, err := setLoadout(&monarchv1.Loadout{ChatFrame: "cf-gold", Nameplate: "np-royal"})
	if err != nil || m.Loadout.ChatFrame != "cf-gold" || m.Loadout.Nameplate != "np-royal" {
		t.Fatalf("equipped = %v, %v", m.GetLoadout(), err)
	}
	// the catalog lists the new kinds
	kinds := map[monarchv1.CatalogKind]bool{}
	for _, it := range catalogOf(t, p) {
		kinds[it.Kind] = true
	}
	if !kinds[monarchv1.CatalogKind_CATALOG_KIND_CHAT_FRAME] || !kinds[monarchv1.CatalogKind_CATALOG_KIND_NAMEPLATE] {
		t.Fatalf("catalog kinds = %v", kinds)
	}
	// a slot left empty resets to its default; the other kinds are untouched
	m, err = setLoadout(&monarchv1.Loadout{Nameplate: "np-royal"})
	if err != nil || m.Loadout.ChatFrame != "cf-default" || m.Loadout.Nameplate != "np-royal" {
		t.Fatalf("partial = %v, %v", m.GetLoadout(), err)
	}
}

func look() *monarchv1.AvatarAppearance {
	return &monarchv1.AvatarAppearance{
		Body: "nu", Outfit: "le-phuc",
		TopColor: "#3d7a6c", BottomColor: "#2b3440", HairColor: "#1c1714", SkinColor: "#e3b48d",
	}
}

func TestSetAppearance(t *testing.T) {
	_, au, ac := start(t)
	ctx := context.Background()
	id := register(t, au, "look@example.com", "Looker")
	res, err := ac.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Me.Appearance != nil {
		t.Fatalf("appearance before set = %v", res.Msg.Me.Appearance)
	}
	set, err := ac.SetAppearance(ctx, connect.NewRequest(&monarchv1.SetAppearanceRequest{Appearance: look()}))
	if err != nil {
		t.Fatal(err)
	}
	if got := set.Msg.Me.Appearance; got == nil || got.Outfit != "le-phuc" || got.Body != "nu" {
		t.Fatalf("set response appearance = %v", got)
	}
	res, err = ac.GetMe(ctx, connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.Me.Appearance; got == nil || got.SkinColor != "#e3b48d" || got.TopColor != "#3d7a6c" {
		t.Fatalf("GetMe appearance = %v", got)
	}
	// A guest sees it on the public profile.
	pub, err := ac.GetPublicProfile(ctx, connect.NewRequest(&monarchv1.GetPublicProfileRequest{UserId: id}))
	if err != nil {
		t.Fatal(err)
	}
	if got := pub.Msg.Profile.Appearance; got == nil || got.HairColor != "#1c1714" {
		t.Fatalf("public appearance = %v", got)
	}
}

func TestSetAppearanceRejectsInvalid(t *testing.T) {
	_, au, ac := start(t)
	register(t, au, "badlook@example.com", "BadLook")
	for name, mutate := range map[string]func(a *monarchv1.AvatarAppearance){
		"outfit":    func(a *monarchv1.AvatarAppearance) { a.Outfit = "ao-giap" },
		"body":      func(a *monarchv1.AvatarAppearance) { a.Body = "" },
		"uppercase": func(a *monarchv1.AvatarAppearance) { a.TopColor = "#ABCDEF" },
	} {
		a := look()
		mutate(a)
		_, err := ac.SetAppearance(context.Background(), connect.NewRequest(&monarchv1.SetAppearanceRequest{Appearance: a}))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("%s: code = %v (%v)", name, connect.CodeOf(err), err)
		}
	}
	_, err := ac.SetAppearance(context.Background(), connect.NewRequest(&monarchv1.SetAppearanceRequest{}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("missing appearance: code = %v (%v)", connect.CodeOf(err), err)
	}
	res, err := ac.GetMe(context.Background(), connect.NewRequest(&monarchv1.GetMeRequest{}))
	if err != nil || res.Msg.Me.Appearance != nil {
		t.Fatalf("rejected look was stored: %v %v", err, res)
	}
}

func TestSetAppearanceNeedsLogin(t *testing.T) {
	a, _, _ := start(t)
	_, guest := clients(a, a.NewClient())
	_, err := guest.SetAppearance(context.Background(), connect.NewRequest(&monarchv1.SetAppearanceRequest{Appearance: look()}))
	wantCode(t, err, connect.CodeUnauthenticated, "")
}

func TestSetAppearanceSoftDeleted(t *testing.T) {
	a, au, ac := start(t)
	id := register(t, au, "gone@example.com", "Goner")
	if _, err := a.Env.Pool.Exec(context.Background(), `UPDATE users SET deleted_at = now() WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	_, err := ac.SetAppearance(context.Background(), connect.NewRequest(&monarchv1.SetAppearanceRequest{Appearance: look()}))
	if err == nil {
		t.Fatal("soft-deleted account set an appearance")
	}
	var n int
	if err := a.Env.Pool.QueryRow(context.Background(), `SELECT count(*) FROM users WHERE id = $1 AND avatar_appearance IS NOT NULL`, id).Scan(&n); err != nil || n != 0 {
		t.Fatalf("stored for deleted user: n=%d err=%v", n, err)
	}
}

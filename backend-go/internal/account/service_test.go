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
		me.Email != "me@example.com" || me.User.DisplayName != "Meee" || me.CreatedAt == nil || len(me.Ratings) != 0 {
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

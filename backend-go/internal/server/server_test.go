package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/validation"
)

func ok(context.Context) error  { return nil }
func bad(context.Context) error { return errors.New("down") }

func get(t *testing.T, h http.Handler, path string) int {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec.Code
}

func TestHealthz(t *testing.T) {
	h := NewHandler(Deps{})
	if c := get(t, h, "/healthz"); c != 200 {
		t.Fatalf("healthz=%d", c)
	}
}

func TestReadyz(t *testing.T) {
	if c := get(t, NewHandler(Deps{Postgres: PingFunc(ok), Redis: PingFunc(ok)}), "/readyz"); c != 200 {
		t.Fatalf("ready=%d", c)
	}
	if c := get(t, NewHandler(Deps{Postgres: PingFunc(ok), Redis: PingFunc(bad)}), "/readyz"); c != 503 {
		t.Fatalf("redis down=%d", c)
	}
	if c := get(t, NewHandler(Deps{}), "/readyz"); c != 503 {
		t.Fatalf("nil deps=%d", c)
	}
}

func TestWSNotImplemented(t *testing.T) {
	if c := get(t, NewHandler(Deps{}), "/ws"); c != http.StatusNotImplemented {
		t.Fatalf("ws=%d", c)
	}
}

func TestUnimplementedRPC(t *testing.T) {
	srv := httptest.NewServer(NewHandler(Deps{}))
	defer srv.Close()
	client := monarchv1connect.NewAuthServiceClient(srv.Client(), srv.URL)
	_, err := client.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: "a@b.c", Password: "x"}))
	if connect.CodeOf(err) != connect.CodeUnimplemented {
		t.Fatalf("code=%v err=%v", connect.CodeOf(err), err)
	}
}

func TestValidateInterceptorRejectsOversizedEmail(t *testing.T) {
	vi, err := validation.NewInterceptor()
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(NewHandler(Deps{Interceptors: []connect.Interceptor{vi}}))
	defer srv.Close()
	client := monarchv1connect.NewAuthServiceClient(srv.Client(), srv.URL)
	_, err = client.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{
		Email: strings.Repeat("a", 255), Password: "x",
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code=%v err=%v", connect.CodeOf(err), err)
	}
	var ce *connect.Error
	if !errors.As(err, &ce) || ce.Message() != apperr.MsgInvalidInput {
		t.Fatalf("message=%v", err)
	}
}

// countingInterceptor stands in for auth/ratelimit: it counts how many
// requests got past the interceptors placed before it.
type countingInterceptor struct{ n *int }

func (c countingInterceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		*c.n++
		return next(ctx, req)
	}
}
func (countingInterceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}
func (countingInterceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return next
}

func TestInterceptorOrder(t *testing.T) {
	vi, err := validation.NewInterceptor()
	if err != nil {
		t.Fatal(err)
	}
	var reached int
	srv := httptest.NewServer(NewHandler(Deps{Interceptors: []connect.Interceptor{vi, countingInterceptor{&reached}}}))
	defer srv.Close()
	client := monarchv1connect.NewAuthServiceClient(srv.Client(), srv.URL)

	_, err = client.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{
		Email: strings.Repeat("a", 255), Password: "x",
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code=%v err=%v", connect.CodeOf(err), err)
	}
	if reached != 0 {
		t.Fatalf("invalid request reached later interceptors %d times", reached)
	}

	_, err = client.Login(context.Background(), connect.NewRequest(&monarchv1.LoginRequest{Email: "a@b.c", Password: "x"}))
	if connect.CodeOf(err) != connect.CodeUnimplemented || reached != 1 {
		t.Fatalf("valid request: code=%v reached=%d", connect.CodeOf(err), reached)
	}
}

func TestOtherServicesStayUnimplemented(t *testing.T) {
	srv := httptest.NewServer(NewHandler(Deps{}))
	defer srv.Close()
	_, err := monarchv1connect.NewGameServiceClient(srv.Client(), srv.URL).
		GetGame(context.Background(), connect.NewRequest(&monarchv1.GetGameRequest{}))
	if connect.CodeOf(err) != connect.CodeUnimplemented {
		t.Fatalf("code=%v err=%v", connect.CodeOf(err), err)
	}
}

func TestOversizedRPCBodyRejectedBeforeInterceptors(t *testing.T) {
	var reached int
	srv := httptest.NewServer(NewHandler(Deps{Interceptors: []connect.Interceptor{countingInterceptor{&reached}}}))
	defer srv.Close()
	// Raw JSON bypasses any client-side size checks.
	body := `{"email":"a@b.vn","password":"` + strings.Repeat("x", 100<<10) + `"}`
	req, err := http.NewRequest(http.MethodPost, srv.URL+monarchv1connect.AuthServiceLoginProcedure, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var got struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
		t.Fatalf("status %d: %v", resp.StatusCode, err)
	}
	if got.Code != "resource_exhausted" {
		t.Fatalf("status %d code %q, want resource_exhausted", resp.StatusCode, got.Code)
	}
	if reached != 0 {
		t.Fatalf("oversized request reached interceptors %d times", reached)
	}
}

func TestAdminServicesMounted(t *testing.T) {
	srv := httptest.NewServer(NewHandler(Deps{}))
	defer srv.Close()
	_, err := monarchv1connect.NewAdminProgressionServiceClient(srv.Client(), srv.URL).
		ListOutbox(context.Background(), connect.NewRequest(&monarchv1.ListOutboxRequest{}))
	if connect.CodeOf(err) != connect.CodeUnimplemented {
		t.Fatalf("code=%v err=%v", connect.CodeOf(err), err)
	}
}

package auth

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"monarch/backend/internal/apperr"
)

func TestOriginGuard(t *testing.T) {
	h := OriginGuard([]string{"https://monarch.vn"}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	cases := []struct {
		name   string
		header map[string]string
		want   int
	}{
		{"cookie + good origin", map[string]string{"Cookie": "monarch_session=x", "Origin": "https://monarch.vn"}, 200},
		{"cookie + bad origin", map[string]string{"Cookie": "monarch_session=x", "Origin": "https://evil.example"}, 403},
		{"admin cookie + good origin", map[string]string{"Cookie": "monarch_admin_session=x", "Origin": "https://monarch.vn"}, 200},
		{"admin cookie + bad origin", map[string]string{"Cookie": "monarch_admin_session=x", "Origin": "https://evil.example"}, 403},
		{"admin cookie + no origin", map[string]string{"Cookie": "monarch_admin_session=x"}, 403},
		{"cookie + no origin", map[string]string{"Cookie": "monarch_session=x"}, 403},
		{"other cookie + no origin", map[string]string{"Cookie": "theme=dark"}, 200},
		{"bearer + no origin", map[string]string{"Authorization": "Bearer abc"}, 200},
		{"nothing", nil, 200},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/x", nil)
			for k, v := range c.header {
				req.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != c.want {
				t.Fatalf("code = %d, want %d", rec.Code, c.want)
			}
			if c.want == 403 {
				if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
					t.Fatalf("content-type = %q", ct)
				}
				var body struct{ Code, Message string }
				if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				if body.Code != "permission_denied" || body.Message != apperr.MsgBadOrigin {
					t.Fatalf("body = %s", rec.Body)
				}
			}
		})
	}
}

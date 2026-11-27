package auth

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"

	"monarch/backend/internal/apperr"
)

// OriginGuard blocks cross-site requests that carry the session cookie:
// they must send an Origin present in allowed. Requests without the session
// cookie (Bearer clients, anonymous calls) pass through.
func OriginGuard(allowed []string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hasSessionCookie(r) && !slices.Contains(allowed, r.Header.Get("Origin")) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"code":    "permission_denied",
				"message": apperr.MsgBadOrigin,
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func hasSessionCookie(r *http.Request) bool {
	for _, line := range r.Header.Values("Cookie") {
		for _, part := range strings.Split(line, ";") {
			if name, _, _ := strings.Cut(strings.TrimSpace(part), "="); name == CookieName || name == AdminCookieName {
				return true
			}
		}
	}
	return false
}

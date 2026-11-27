package auth

import (
	"net/http"
	"time"

	"monarch/backend/internal/principal"
)

// Cookie names, one per session scope.
const (
	// CookieName is the player (web app) session cookie name.
	CookieName = "monarch_session"
	// AdminCookieName is the admin app session cookie name.
	AdminCookieName = "monarch_admin_session"
)

// SessionTTL is the sliding lifetime of a session.
const SessionTTL = 30 * 24 * time.Hour

// CookieNameFor returns the session cookie name of scope.
func CookieNameFor(scope principal.Scope) string {
	if scope == principal.ScopeAdmin {
		return AdminCookieName
	}
	return CookieName
}

// SessionCookie builds the session cookie of scope carrying the raw token.
func SessionCookie(scope principal.Scope, raw string, secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     CookieNameFor(scope),
		Value:    raw,
		Path:     "/",
		MaxAge:   int(SessionTTL / time.Second),
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	}
}

// ClearSessionCookie builds a cookie that removes the session cookie of scope.
func ClearSessionCookie(scope principal.Scope, secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     CookieNameFor(scope),
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	}
}

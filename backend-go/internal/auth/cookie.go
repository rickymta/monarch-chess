package auth

import (
	"net/http"
	"time"
)

// CookieName is the session cookie name.
const CookieName = "monarch_session"

// SessionTTL is the sliding lifetime of a session.
const SessionTTL = 30 * 24 * time.Hour

// SessionCookie builds the session cookie carrying the raw token.
func SessionCookie(raw string, secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     CookieName,
		Value:    raw,
		Path:     "/",
		MaxAge:   int(SessionTTL / time.Second),
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	}
}

// ClearSessionCookie builds a cookie that removes the session cookie.
func ClearSessionCookie(secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     CookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	}
}

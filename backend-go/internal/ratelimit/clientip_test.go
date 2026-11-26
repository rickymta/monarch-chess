package ratelimit_test

import (
	"net/http"
	"net/netip"
	"testing"

	"monarch/backend/internal/ratelimit"
)

var trusted = []netip.Prefix{netip.MustParsePrefix("172.16.0.0/12"), netip.MustParsePrefix("127.0.0.0/8")}

func TestClientIP(t *testing.T) {
	tests := []struct{ name, peer, xff, want string }{
		{"trusted peer", "172.18.0.5:4000", "203.0.113.9, 172.18.0.2", "203.0.113.9"},
		{"untrusted peer ignores xff", "198.51.100.1:4000", "1.2.3.4", "198.51.100.1"},
		{"spoofed left entry skipped", "172.18.0.5:1", "9.9.9.9, 203.0.113.9", "203.0.113.9"},
		{"all trusted falls back to peer", "172.18.0.5:1", "172.18.0.2", "172.18.0.5"},
		{"no xff", "172.18.0.5:1", "", "172.18.0.5"},
		{"peer without port", "198.51.100.1", "", "198.51.100.1"},
		{"garbage xff entry", "172.18.0.5:1", "nonsense", "172.18.0.5"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			h := http.Header{}
			if tc.xff != "" {
				h.Set("X-Forwarded-For", tc.xff)
			}
			if got := ratelimit.ClientIP(tc.peer, h, trusted); got != tc.want {
				t.Fatalf("got %q want %q", got, tc.want)
			}
		})
	}
}

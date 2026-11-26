package ratelimit

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// ClientIP returns the caller's IP. X-Forwarded-For is honoured only when the
// direct peer is a trusted proxy; it is then read right to left, skipping
// trusted proxies, and the first untrusted entry wins. Otherwise (or when no
// such entry exists) the peer's own IP is returned.
func ClientIP(peerAddr string, h http.Header, trusted []netip.Prefix) string {
	peer := parseHostAddr(peerAddr)
	if !peer.IsValid() {
		return strings.TrimSpace(peerAddr)
	}
	if !isTrusted(peer, trusted) {
		return peer.String()
	}
	parts := strings.Split(strings.Join(h.Values("X-Forwarded-For"), ","), ",")
	for i := len(parts) - 1; i >= 0; i-- {
		a, err := netip.ParseAddr(strings.TrimSpace(parts[i]))
		if err != nil {
			break // untrustworthy chain; fall back to the peer
		}
		if a = a.Unmap(); !isTrusted(a, trusted) {
			return a.String()
		}
	}
	return peer.String()
}

func parseHostAddr(s string) netip.Addr {
	if host, _, err := net.SplitHostPort(s); err == nil {
		s = host
	}
	a, err := netip.ParseAddr(strings.TrimSpace(s))
	if err != nil {
		return netip.Addr{}
	}
	return a.Unmap()
}

func isTrusted(a netip.Addr, trusted []netip.Prefix) bool {
	for _, p := range trusted {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// subjectIP is the form of an IP used in rate-limit subjects: IPv4 as is,
// IPv6 masked to its /64 (one subscriber typically owns a whole /64, so
// per-address limits would be trivial to evade).
func subjectIP(ip string) string {
	a, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	a = a.Unmap()
	if a.Is4() {
		return a.String()
	}
	p, err := a.Prefix(64)
	if err != nil {
		return ip
	}
	return p.Addr().String() + "/64"
}

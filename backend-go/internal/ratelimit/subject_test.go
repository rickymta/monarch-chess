package ratelimit

import "testing"

func TestSubjectIPMasksIPv6(t *testing.T) {
	tests := []struct{ in, want string }{
		{"203.0.113.9", "203.0.113.9"},
		{"::ffff:203.0.113.9", "203.0.113.9"},
		{"2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"},
		{"2001:db8:1:2:1::1", "2001:db8:1:2::/64"}, // same /64, same subject
		{"2001:db8:1:3::1", "2001:db8:1:3::/64"},
		{"not-an-ip", "not-an-ip"},
	}
	for _, tc := range tests {
		if got := subjectIP(tc.in); got != tc.want {
			t.Errorf("subjectIP(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

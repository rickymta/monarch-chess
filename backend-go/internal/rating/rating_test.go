package rating

import (
	"testing"

	monarchv1 "monarch/backend/gen/monarch/v1"
)

func TestCategoryOf(t *testing.T) {
	tests := []struct {
		init, inc uint32
		want      Category
		ok        bool
	}{
		{60, 0, Bullet, true}, {120, 1, Bullet, true},
		{180, 0, Blitz, true}, {300, 3, Blitz, true},
		{480, 0, Rapid, true}, {600, 0, Rapid, true}, {900, 10, Rapid, true},
		{0, 0, "", false},
	}
	for _, tt := range tests {
		got, ok := CategoryOf(tt.init, tt.inc)
		if got != tt.want || ok != tt.ok {
			t.Errorf("CategoryOf(%d,%d) = %q,%v", tt.init, tt.inc, got, ok)
		}
	}
}

func TestProto(t *testing.T) {
	for _, c := range All {
		back, ok := FromProto(c.Proto())
		if !ok || back != c {
			t.Errorf("roundtrip %q failed", c)
		}
	}
	if _, ok := FromProto(monarchv1.RatingCategory_RATING_CATEGORY_UNSPECIFIED); ok {
		t.Error("unspecified should be false")
	}
	if _, ok := FromProto(monarchv1.RatingCategory(99)); ok {
		t.Error("unknown should be false")
	}
}

func TestKFactor(t *testing.T) {
	tests := []struct{ r, g, want int }{
		{1200, 0, 40}, {1200, 29, 40}, {1200, 30, 20}, {2399, 100, 20}, {2400, 100, 10},
	}
	for _, tt := range tests {
		if got := KFactor(tt.r, tt.g); got != tt.want {
			t.Errorf("KFactor(%d,%d) = %d, want %d", tt.r, tt.g, got, tt.want)
		}
	}
}

func TestDelta(t *testing.T) {
	tests := []struct {
		r, g, opp int
		s         float64
		want      int
	}{
		{1200, 0, 1200, 1, 20}, {1200, 0, 1200, 0.5, 0}, {1500, 40, 1200, 0, -17}, {2400, 100, 2400, 1, 5},
	}
	for _, tt := range tests {
		if got := Delta(tt.r, tt.g, tt.opp, tt.s); got != tt.want {
			t.Errorf("Delta(%d,%d,%d,%v) = %d, want %d", tt.r, tt.g, tt.opp, tt.s, got, tt.want)
		}
	}
}

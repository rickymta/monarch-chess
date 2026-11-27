package matchmaking_test

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"monarch/backend/internal/matchmaking"
)

var params = matchmaking.Params{InitialRange: 100, Step: 50, StepEvery: 5 * time.Second, AnyAfter: 30 * time.Second}

func TestWindow(t *testing.T) {
	for _, c := range []struct {
		wait      time.Duration
		rng       int
		unlimited bool
	}{
		{0, 100, false},
		{4900 * time.Millisecond, 100, false},
		{5 * time.Second, 150, false},
		{29 * time.Second, 350, false},
		{30 * time.Second, 0, true},
		{time.Hour, 0, true},
	} {
		rng, unl := matchmaking.Window(c.wait, params)
		if unl != c.unlimited || (!unl && rng != c.rng) {
			t.Errorf("Window(%v) = %d,%v want %d,%v", c.wait, rng, unl, c.rng, c.unlimited)
		}
	}
}

func ent(id byte, rating int, joined time.Time) matchmaking.Entry {
	return matchmaking.Entry{UserID: uuid.UUID{15: id}, Rating: rating, JoinedAt: joined}
}

func ids(pairs [][2]matchmaking.Entry) [][2]byte {
	out := make([][2]byte, len(pairs))
	for i, p := range pairs {
		out[i] = [2]byte{p[0].UserID[15], p[1].UserID[15]}
	}
	return out
}

func eq(a, b [][2]byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestPair(t *testing.T) {
	now := t0.Add(time.Minute)
	never := func(a, b uuid.UUID) bool { return false }
	ago := func(d time.Duration) time.Time { return now.Add(-d) }
	for _, c := range []struct {
		name    string
		entries []matchmaking.Entry
		blocked func(a, b uuid.UUID) bool
		want    [][2]byte
	}{
		{"close ratings pair at once", []matchmaking.Entry{ent(1, 1200, now), ent(2, 1290, now)}, never, [][2]byte{{1, 2}}},
		{"gap 150 not yet at 4.9s", []matchmaking.Entry{ent(1, 1200, ago(4900*time.Millisecond)), ent(2, 1350, now)}, never, [][2]byte{}},
		{"gap 150 pairs at 5s", []matchmaking.Entry{ent(1, 1200, ago(5*time.Second)), ent(2, 1350, now)}, never, [][2]byte{{1, 2}}},
		{"gap 150 pairs after 10s", []matchmaking.Entry{ent(1, 1200, ago(10*time.Second)), ent(2, 1350, now)}, never, [][2]byte{{1, 2}}},
		{"unlimited after 30s", []matchmaking.Entry{ent(1, 800, ago(30*time.Second)), ent(2, 2000, now)}, never, [][2]byte{{1, 2}}},
		{"blocked never pairs", []matchmaking.Entry{ent(1, 1200, ago(time.Hour)), ent(2, 1200, ago(time.Hour))},
			func(a, b uuid.UUID) bool { return true }, [][2]byte{}},
		{"closest wins", []matchmaking.Entry{ent(1, 1200, now), ent(2, 1210, now), ent(3, 1500, now)}, never, [][2]byte{{1, 2}}},
		{"longest waiter first", []matchmaking.Entry{ent(2, 1150, now), ent(3, 1100, now), ent(1, 1000, ago(10*time.Second))}, never, [][2]byte{{1, 3}}},
		{"blocked opponent skipped for next closest", []matchmaking.Entry{ent(1, 1200, ago(time.Second)), ent(2, 1200, now), ent(3, 1250, now)},
			func(a, b uuid.UUID) bool { return a[15]+b[15] == 3 }, [][2]byte{{1, 3}}},
	} {
		t.Run(c.name, func(t *testing.T) {
			got := ids(matchmaking.Pair(c.entries, now, params, c.blocked))
			if !eq(got, c.want) {
				t.Fatalf("pairs = %v, want %v", got, c.want)
			}
			// Same input in another order gives the same result.
			rev := make([]matchmaking.Entry, len(c.entries))
			for i, e := range c.entries {
				rev[len(rev)-1-i] = e
			}
			if again := ids(matchmaking.Pair(rev, now, params, c.blocked)); !eq(again, c.want) {
				t.Fatalf("reversed input gave %v, want %v", again, c.want)
			}
		})
	}
}

func TestChooseWhite(t *testing.T) {
	heads, tails := func() bool { return true }, func() bool { return false }
	if matchmaking.ChooseWhite(2, -1, heads) {
		t.Error("(2,-1): B should be white")
	}
	if !matchmaking.ChooseWhite(-3, 0, tails) {
		t.Error("(-3,0): A should be white")
	}
	if !matchmaking.ChooseWhite(1, 1, heads) || matchmaking.ChooseWhite(1, 1, tails) {
		t.Error("(1,1): coin decides")
	}
}

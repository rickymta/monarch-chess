package matchmaking

import (
	"time"

	"github.com/google/uuid"

	"monarch/backend/internal/game"
	"monarch/backend/internal/settings"
)

// Params control how the Elo window widens with waiting time.
type Params struct {
	InitialRange, Step  int
	StepEvery, AnyAfter time.Duration
}

// ParamsFrom reads the matchmaking parameters of a settings snapshot.
func ParamsFrom(s settings.Snapshot) Params {
	return Params{InitialRange: s.MMInitialRange, Step: s.MMRangeStep, StepEvery: s.MMRangeStepEvery, AnyAfter: s.MMAnyAfter}
}

// Window is the Elo difference a player who waited the given time accepts.
// unlimited is true once the wait reaches AnyAfter.
func Window(waited time.Duration, p Params) (rng int, unlimited bool) {
	if waited >= p.AnyAfter {
		return 0, true
	}
	rng = p.InitialRange
	if p.StepEvery > 0 && waited > 0 {
		rng += p.Step * int(waited/p.StepEvery)
	}
	return rng, false
}

func waitedFor(e Entry, now time.Time) time.Duration {
	if d := now.Sub(e.JoinedAt); d > 0 {
		return d
	}
	return 0
}

// older reports whether a ranks before b: joined earlier, then lower id.
func older(a, b Entry) bool {
	if !a.JoinedAt.Equal(b.JoinedAt) {
		return a.JoinedAt.Before(b.JoinedAt)
	}
	return a.UserID.String() < b.UserID.String()
}

func absInt(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// Pair matches entries of one pool. The longest-waiting player is served
// first and takes the closest-rated acceptable opponent (ties: the one who
// waited longer). blocked pairs are never matched. The result depends only on
// the input, never on its order.
func Pair(entries []Entry, now time.Time, p Params, blocked func(a, b uuid.UUID) bool) [][2]Entry {
	order := make([]Entry, len(entries))
	copy(order, entries)
	// Insertion sort: pools are small and it keeps the order stable and total.
	for i := 1; i < len(order); i++ {
		for j := i; j > 0 && older(order[j], order[j-1]); j-- {
			order[j], order[j-1] = order[j-1], order[j]
		}
	}
	used := make([]bool, len(order))
	var out [][2]Entry
	for i, x := range order {
		if used[i] {
			continue
		}
		rng, unlimited := Window(waitedFor(x, now), p)
		best := -1
		for j := i + 1; j < len(order); j++ {
			y := order[j]
			if used[j] || y.UserID == x.UserID {
				continue
			}
			d := absInt(x.Rating - y.Rating)
			if !unlimited && d > rng {
				continue
			}
			if blocked != nil && blocked(x.UserID, y.UserID) {
				continue
			}
			// order is oldest-first, so on equal distance the first found is older.
			if best < 0 || d < absInt(x.Rating-order[best].Rating) {
				best = j
			}
		}
		if best >= 0 {
			used[i], used[best] = true, true
			out = append(out, [2]Entry{x, order[best]})
		}
	}
	return out
}

// ChooseWhite reports whether A plays white: the player with the smaller
// recent balance (white games minus black games) takes white, and equal
// balances are decided by coin. game.StartMatch applies the same rule.
func ChooseWhite(balanceA, balanceB int, coin func() bool) bool {
	return game.ChooseWhite(balanceA, balanceB, coin)
}

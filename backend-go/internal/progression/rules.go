// Package progression holds the pure rules for levels, rank tiers and seasons.
package progression

import (
	"fmt"
	"time"
	_ "time/tzdata" // Asia/Ho_Chi_Minh must resolve in minimal images

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/settings"
)

// Result is a game outcome from one player's point of view.
type Result int

const (
	Win Result = iota
	Draw
	Loss
)

// Tier is a major rank tier.
type Tier int

const (
	Pawn Tier = iota
	Knight
	Bishop
	Rook
	Queen
	King
)

var tierKeys = [...]string{"tot", "ma", "tuong", "xe", "hau", "vua"}

// Key returns the stable storage key of the tier.
func (t Tier) Key() string {
	if t < Pawn || t > King {
		return ""
	}
	return tierKeys[t]
}

// TierFromKey parses a key produced by Tier.Key.
func TierFromKey(s string) (Tier, bool) {
	for i, k := range tierKeys {
		if k == s {
			return Tier(i), true
		}
	}
	return 0, false
}

// Proto maps the tier to its API enum.
func (t Tier) Proto() monarchv1.RankTier {
	if t < Pawn || t > King {
		return monarchv1.RankTier_RANK_TIER_UNSPECIFIED
	}
	return monarchv1.RankTier(int32(t) + 1)
}

// Params are the tunable progression settings.
type Params struct {
	XPWin, XPDraw, XPLoss              int
	RankWin, RankDraw, RankLoss        int
	UpsetPerTier, UpsetMax, RankMinPly int
}

// RewardMinPly is the anti-farm ply threshold shared with point rewards.
const RewardMinPly = 20

const (
	divisionSize = 100
	tierSize     = 300
	kingStart    = 1500
)

// LevelForXP derives the level from total XP. Going from level L to L+1 costs 100*L.
func LevelForXP(xp int64) (level int, intoLevel, forNext int64) {
	if xp < 0 {
		xp = 0
	}
	level = 1
	for xp >= int64(100*level) {
		xp -= int64(100 * level)
		level++
	}
	return level, xp, int64(100 * level)
}

func quickEnd(termination string) bool {
	return termination == "resign" || termination == "abandon"
}

// XPForGame returns the XP earned for a finished game.
func XPForGame(r Result, termination string, ply int, p Params) int {
	if (quickEnd(termination) || termination == "agreement") && ply < RewardMinPly {
		return 0
	}
	switch r {
	case Win:
		return p.XPWin
	case Draw:
		return p.XPDraw
	default:
		return p.XPLoss
	}
}

// RankCounts reports whether a game counts toward rank points and game totals.
func RankCounts(termination string, ply int, p Params) bool {
	if (quickEnd(termination) || termination == "agreement") && ply < p.RankMinPly {
		return false
	}
	return true
}

// TierOf returns the tier and division (3, 2, 1; King has division 0).
func TierOf(points int) (Tier, int) {
	if points >= kingStart {
		return King, 0
	}
	if points < 0 {
		points = 0
	}
	return Tier(points / tierSize), 3 - (points%tierSize)/divisionSize
}

// TierFloor returns the lowest points of the major tier containing points.
func TierFloor(points int) int {
	t, _ := TierOf(points)
	return int(t) * tierSize
}

// RankDelta returns the rank point change for a game.
func RankDelta(r Result, self, opp int, p Params) int {
	switch r {
	case Win:
		d := p.RankWin
		st, _ := TierOf(self)
		ot, _ := TierOf(opp)
		if diff := int(ot - st); diff > 0 {
			d += min(p.UpsetMax, p.UpsetPerTier*diff)
		}
		return d
	case Draw:
		return p.RankDraw
	default:
		return -p.RankLoss
	}
}

// ApplyRank applies delta; a loss never drops below the current tier floor, and the result is never negative.
func ApplyRank(points, delta int) int {
	res := points + delta
	if delta < 0 {
		if floor := TierFloor(points); res < floor {
			res = floor
		}
	}
	return max(0, res)
}

var vn = mustLoc("Asia/Ho_Chi_Minh")

func mustLoc(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return loc
}

// SeasonFor returns the calendar month (Vietnam time) containing t as a season, with UTC bounds.
func SeasonFor(t time.Time) (id string, start, end time.Time) {
	y, m, _ := t.In(vn).Date()
	start = time.Date(y, m, 1, 0, 0, 0, 0, vn).UTC()
	end = time.Date(y, m+1, 1, 0, 0, 0, 0, vn).UTC()
	return fmt.Sprintf("%04d-%02d", y, int(m)), start, end
}

// SeasonStartPoints returns the opening points of a new season.
func SeasonStartPoints(prevFinal int) int { return max(0, prevFinal-tierSize) }

// RewardTiers lists the tiers from Knight up to the tier of peak.
func RewardTiers(peak int) []Tier {
	top, _ := TierOf(peak)
	var out []Tier
	for t := Knight; t <= top; t++ {
		out = append(out, t)
	}
	return out
}

// ParamsFrom extracts the progression parameters from a settings snapshot.
func ParamsFrom(s settings.Snapshot) Params {
	return Params{
		XPWin: s.XPWin, XPDraw: s.XPDraw, XPLoss: s.XPLoss,
		RankWin: s.RankWin, RankDraw: s.RankDraw, RankLoss: s.RankLoss,
		UpsetPerTier: s.RankUpsetBonusPerTier, UpsetMax: s.RankUpsetBonusMax,
		RankMinPly: s.RankMinPly,
	}
}

// Package rating computes Elo ratings per category: classification, K-factor
// and rating deltas. It is pure and has no I/O.
package rating

import (
	"math"

	monarchv1 "monarch/backend/gen/monarch/v1"
)

// Category is an Elo rating category.
type Category string

const (
	Bullet Category = "bullet"
	Blitz  Category = "blitz"
	Rapid  Category = "rapid"
)

// Initial is the starting rating.
const Initial = 1200

// All lists every rating category.
var All = []Category{Bullet, Blitz, Rapid}

// CategoryOf classifies a time control by estimated duration
// (initial + 40*increment seconds). It returns false for unlimited controls.
func CategoryOf(initialSec, incSec uint32) (Category, bool) {
	if initialSec == 0 && incSec == 0 {
		return "", false
	}
	est := uint64(initialSec) + 40*uint64(incSec)
	switch {
	case est < 180:
		return Bullet, true
	case est < 480:
		return Blitz, true
	default:
		return Rapid, true
	}
}

// Proto maps the category to its protobuf enum.
func (c Category) Proto() monarchv1.RatingCategory {
	switch c {
	case Bullet:
		return monarchv1.RatingCategory_RATING_CATEGORY_BULLET
	case Blitz:
		return monarchv1.RatingCategory_RATING_CATEGORY_BLITZ
	case Rapid:
		return monarchv1.RatingCategory_RATING_CATEGORY_RAPID
	}
	return monarchv1.RatingCategory_RATING_CATEGORY_UNSPECIFIED
}

// FromProto maps a protobuf enum to a category; false for unspecified/unknown.
func FromProto(p monarchv1.RatingCategory) (Category, bool) {
	switch p {
	case monarchv1.RatingCategory_RATING_CATEGORY_BULLET:
		return Bullet, true
	case monarchv1.RatingCategory_RATING_CATEGORY_BLITZ:
		return Blitz, true
	case monarchv1.RatingCategory_RATING_CATEGORY_RAPID:
		return Rapid, true
	}
	return "", false
}

// KFactor returns 40 before 30 games, 10 from rating 2400, else 20.
func KFactor(rating, games int) int {
	switch {
	case games < 30:
		return 40
	case rating >= 2400:
		return 10
	default:
		return 20
	}
}

// Delta returns the rating change for score (1 win, 0.5 draw, 0 loss).
func Delta(rating, games, opp int, score float64) int {
	e := 1 / (1 + math.Pow(10, float64(opp-rating)/400))
	return int(math.Round(float64(KFactor(rating, games)) * (score - e)))
}

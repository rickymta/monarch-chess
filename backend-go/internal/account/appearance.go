package account

import (
	"encoding/json"
	"regexp"
	"slices"

	monarchv1 "monarch/backend/gen/monarch/v1"
)

const msgAppearance = "Ngoại hình không hợp lệ."

// Wardrobe ids; they match the web client and the buf.validate rules in
// common.proto. Go validates again on write as defence in depth.
var (
	appearanceBodies  = []string{"nam", "nu"}
	appearanceOutfits = []string{"thuong-phuc", "the-thao", "le-phuc", "hoang-gia"}
	colourRE          = regexp.MustCompile(`^#[0-9a-f]{6}$`)
)

// appearanceJSON is the shape stored in users.avatar_appearance.
type appearanceJSON struct {
	Body   string `json:"body"`
	Outfit string `json:"outfit"`
	Top    string `json:"top"`
	Bottom string `json:"bottom"`
	Hair   string `json:"hair"`
	Skin   string `json:"skin"`
}

// ValidateAppearance checks a look against the wardrobe ids and colour format.
func ValidateAppearance(a *monarchv1.AvatarAppearance) error {
	if a == nil ||
		!slices.Contains(appearanceBodies, a.Body) ||
		!slices.Contains(appearanceOutfits, a.Outfit) ||
		!colourRE.MatchString(a.TopColor) || !colourRE.MatchString(a.BottomColor) ||
		!colourRE.MatchString(a.HairColor) || !colourRE.MatchString(a.SkinColor) {
		return invalid(msgAppearance)
	}
	return nil
}

// EncodeAppearance validates a look and returns the JSON stored in the column.
func EncodeAppearance(a *monarchv1.AvatarAppearance) ([]byte, error) {
	if err := ValidateAppearance(a); err != nil {
		return nil, err
	}
	return json.Marshal(appearanceJSON{
		Body: a.Body, Outfit: a.Outfit,
		Top: a.TopColor, Bottom: a.BottomColor, Hair: a.HairColor, Skin: a.SkinColor,
	})
}

// DecodeAppearance reads the column value. It returns nil for NULL, empty,
// malformed JSON or a value that no longer validates (for example an outfit
// removed later): such a player counts as having chosen nothing.
func DecodeAppearance(b []byte) *monarchv1.AvatarAppearance {
	if len(b) == 0 {
		return nil
	}
	var j appearanceJSON
	if err := json.Unmarshal(b, &j); err != nil {
		return nil
	}
	a := &monarchv1.AvatarAppearance{
		Body: j.Body, Outfit: j.Outfit,
		TopColor: j.Top, BottomColor: j.Bottom, HairColor: j.Hair, SkinColor: j.Skin,
	}
	if ValidateAppearance(a) != nil {
		return nil
	}
	return a
}

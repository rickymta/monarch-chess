package account

import (
	"testing"

	monarchv1 "monarch/backend/gen/monarch/v1"
)

func goodLook() *monarchv1.AvatarAppearance {
	return &monarchv1.AvatarAppearance{
		Body: "nam", Outfit: "thuong-phuc",
		TopColor: "#3d7a6c", BottomColor: "#2b3440", HairColor: "#1c1714", SkinColor: "#e3b48d",
	}
}

func TestValidateAppearance(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(a *monarchv1.AvatarAppearance)
		ok     bool
	}{
		{"good", func(a *monarchv1.AvatarAppearance) {}, true},
		{"female royal", func(a *monarchv1.AvatarAppearance) { a.Body, a.Outfit = "nu", "hoang-gia" }, true},
		{"bad body", func(a *monarchv1.AvatarAppearance) { a.Body = "khac" }, false},
		{"empty body", func(a *monarchv1.AvatarAppearance) { a.Body = "" }, false},
		{"bad outfit", func(a *monarchv1.AvatarAppearance) { a.Outfit = "ao-giap" }, false},
		{"uppercase colour", func(a *monarchv1.AvatarAppearance) { a.TopColor = "#3D7A6C" }, false},
		{"short colour", func(a *monarchv1.AvatarAppearance) { a.BottomColor = "#fff" }, false},
		{"no hash", func(a *monarchv1.AvatarAppearance) { a.HairColor = "1c1714" }, false},
		{"long colour", func(a *monarchv1.AvatarAppearance) { a.SkinColor = "#e3b48d00" }, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			a := goodLook()
			tc.mutate(a)
			err := ValidateAppearance(a)
			if tc.ok && err != nil {
				t.Fatalf("err = %v", err)
			}
			if !tc.ok {
				isInvalid(t, err, msgAppearance)
			}
		})
	}
	isInvalid(t, ValidateAppearance(nil), msgAppearance)
}

func TestEncodeDecodeAppearance(t *testing.T) {
	b, err := EncodeAppearance(goodLook())
	if err != nil {
		t.Fatal(err)
	}
	want := `{"body":"nam","outfit":"thuong-phuc","top":"#3d7a6c","bottom":"#2b3440","hair":"#1c1714","skin":"#e3b48d"}`
	if string(b) != want {
		t.Fatalf("json = %s", b)
	}
	got := DecodeAppearance(b)
	if got == nil || got.Body != "nam" || got.Outfit != "thuong-phuc" || got.TopColor != "#3d7a6c" ||
		got.BottomColor != "#2b3440" || got.HairColor != "#1c1714" || got.SkinColor != "#e3b48d" {
		t.Fatalf("decoded = %v", got)
	}
	bad := goodLook()
	bad.Outfit = "x"
	if _, err := EncodeAppearance(bad); err == nil {
		t.Fatal("encode accepted an invalid look")
	}
}

func TestDecodeAppearanceDropsBadData(t *testing.T) {
	for name, in := range map[string][]byte{
		"null":           nil,
		"empty":          {},
		"json null":      []byte("null"),
		"malformed":      []byte(`{"body":`),
		"not object":     []byte(`[1,2]`),
		"removed outfit": []byte(`{"body":"nam","outfit":"ao-giap","top":"#3d7a6c","bottom":"#2b3440","hair":"#1c1714","skin":"#e3b48d"}`),
		"bad colour":     []byte(`{"body":"nam","outfit":"the-thao","top":"red","bottom":"#2b3440","hair":"#1c1714","skin":"#e3b48d"}`),
		"missing field":  []byte(`{"body":"nam","outfit":"the-thao"}`),
	} {
		t.Run(name, func(t *testing.T) {
			if got := DecodeAppearance(in); got != nil {
				t.Fatalf("got %v, want nil", got)
			}
		})
	}
}

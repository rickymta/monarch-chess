package account

import (
	"strings"
	"testing"

	"connectrpc.com/connect"
)

func isInvalid(t *testing.T, err error, msg string) {
	t.Helper()
	ce, ok := err.(*connect.Error)
	if !ok || ce.Code() != connect.CodeInvalidArgument || ce.Message() != msg {
		t.Fatalf("err=%v", err)
	}
}

func TestNormalizeEmail(t *testing.T) {
	got, err := NormalizeEmail(" Quan@Example.COM ")
	if err != nil || got != "quan@example.com" {
		t.Fatalf("%q %v", got, err)
	}
	for _, in := range []string{"a", "Tên <a@b.vn>", "a@b", strings.Repeat("a", 243) + "@example.com"} {
		_, err := NormalizeEmail(in)
		isInvalid(t, err, "Email không hợp lệ.")
	}
}

func TestNormalizeDisplayName(t *testing.T) {
	for in, want := range map[string]string{"  Vua   Cờ  ": "Vua Cờ", "Hậu_01": "Hậu_01", "A-b.c": "A-b.c"} {
		got, err := NormalizeDisplayName(in)
		if err != nil || got != want {
			t.Fatalf("%q: %q %v", in, got, err)
		}
	}
	// NFD input is composed to NFC.
	if got, err := NormalizeDisplayName("Cổ vua"); err != nil || got != "Cổ vua" {
		t.Fatalf("%q %v", got, err)
	}
	for _, in := range []string{"ab", "a​bc", "tên\u0007x", "👑king", strings.Repeat("a", 21), "a!bc", "   ",
		"Qu\u034fan", "\u3164\u3164\u3164", "abc\U000E0100", "abc\u180b", "\u0300\u0301\u0302", "1\u20e3ab", "a\u0300\u0301\u0302\u0303bc", "ab\u0300 \u0301c"} {
		_, err := NormalizeDisplayName(in)
		isInvalid(t, err, "Tên hiển thị cần 3–20 ký tự: chữ, số, dấu cách, _ - .")
	}
}

func TestValidatePassword(t *testing.T) {
	for _, in := range []string{"1234567", "        ", strings.Repeat("a", 129)} {
		isInvalid(t, ValidatePassword(in), "Mật khẩu cần từ 8 đến 128 ký tự.")
	}
	for _, in := range []string{"mật khẩu", strings.Repeat("a", 128)} {
		if err := ValidatePassword(in); err != nil {
			t.Fatal(err)
		}
	}
}

func TestValidateAvatar(t *testing.T) {
	if err := ValidateAvatar("knight"); err != nil {
		t.Fatal(err)
	}
	isInvalid(t, ValidateAvatar("dragon"), "Ảnh đại diện không hợp lệ.")
}

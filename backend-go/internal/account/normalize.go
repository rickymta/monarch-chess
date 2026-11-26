package account

import (
	"net/mail"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"
	"golang.org/x/text/unicode/norm"

	"monarch/backend/internal/apperr"
)

// Avatars lists the selectable avatar identifiers.
var Avatars = []string{"pawn", "knight", "bishop", "rook", "queen", "king"}

const (
	msgEmail    = "Email không hợp lệ."
	msgPassword = "Mật khẩu cần từ 8 đến 128 ký tự."
	msgName     = "Tên hiển thị cần 3–20 ký tự: chữ, số, dấu cách, _ - ."
	msgAvatar   = "Ảnh đại diện không hợp lệ."
)

func invalid(msg string) error { return apperr.New(connect.CodeInvalidArgument, msg) }

// NormalizeEmail trims and lowercases an address and checks it is a bare
// local@domain of at most 254 characters with a dotted domain.
func NormalizeEmail(s string) (string, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" || utf8.RuneCountInString(s) > 254 {
		return "", invalid(msgEmail)
	}
	addr, err := mail.ParseAddress(s)
	if err != nil || addr.Name != "" || addr.Address != s {
		return "", invalid(msgEmail)
	}
	at := strings.LastIndex(s, "@")
	if at <= 0 || !strings.Contains(s[at+1:], ".") {
		return "", invalid(msgEmail)
	}
	return s, nil
}

// ValidatePassword checks length (8-128 runes) and rejects whitespace-only
// passwords. The password is never trimmed.
func ValidatePassword(s string) error {
	n := utf8.RuneCountInString(s)
	if n < 8 || n > 128 || strings.TrimSpace(s) == "" {
		return invalid(msgPassword)
	}
	return nil
}

// NormalizeDisplayName applies NFC, trims and collapses whitespace, then
// validates length and the allowed character set.
func NormalizeDisplayName(s string) (string, error) {
	s = strings.Join(strings.Fields(norm.NFC.String(s)), " ")
	if n := utf8.RuneCountInString(s); n < 3 || n > 20 {
		return "", invalid(msgName)
	}
	for _, r := range s {
		if !allowedNameRune(r) {
			return "", invalid(msgName)
		}
	}
	return s, nil
}

func allowedNameRune(r rune) bool {
	switch {
	case r == ' ' || r == '_' || r == '-' || r == '.':
		return true
	case unicode.IsLetter(r), unicode.IsDigit(r):
		return true
	case unicode.IsMark(r):
		// Combining marks are fine, but variation selectors (emoji
		// presentation) are not.
		return !(r >= 0xFE00 && r <= 0xFE0F)
	}
	// Everything else (control, zero-width/format, symbols/emoji) is rejected.
	return false
}

// ValidateAvatar checks the avatar identifier against Avatars.
func ValidateAvatar(s string) error {
	if !slices.Contains(Avatars, s) {
		return invalid(msgAvatar)
	}
	return nil
}

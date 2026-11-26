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
	prevLetter, marks := false, 0
	for _, r := range s {
		switch {
		case unicode.Is(unicode.Other_Default_Ignorable_Code_Point, r),
			unicode.Is(unicode.Variation_Selector, r),
			unicode.Is(unicode.Me, r):
			return "", invalid(msgName)
		case unicode.IsMark(r):
			// A mark must follow a letter (or a previous mark) and stacks are
			// capped, which blocks invisible and Zalgo-style names.
			marks++
			if !prevLetter || marks > maxStackedMarks {
				return "", invalid(msgName)
			}
			continue
		case unicode.IsLetter(r):
			prevLetter = true
		case unicode.IsDigit(r), r == ' ', r == '_', r == '-', r == '.':
			prevLetter = false
		default:
			// Control, format/zero-width, symbols and emoji.
			return "", invalid(msgName)
		}
		marks = 0
	}
	return s, nil
}

// maxStackedMarks bounds consecutive combining marks after a letter.
const maxStackedMarks = 2

// ValidateAvatar checks the avatar identifier against Avatars.
func ValidateAvatar(s string) error {
	if !slices.Contains(Avatars, s) {
		return invalid(msgAvatar)
	}
	return nil
}

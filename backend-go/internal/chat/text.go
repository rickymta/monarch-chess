package chat

import (
	"errors"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// MaxBodyRunes is the longest message body (characters) after normalisation.
const MaxBodyRunes = 200

// Errors returned by Normalize.
var (
	ErrEmpty   = errors.New("chat: empty message")
	ErrTooLong = errors.New("chat: message too long")
)

// Normalize prepares a message body: NFC form, control characters, newlines
// and tabs become spaces, runs of whitespace collapse to one space, the ends
// are trimmed, and invisible direction overrides and zero-width spaces are
// dropped. An empty result is ErrEmpty; more than MaxBodyRunes characters is
// ErrTooLong.
func Normalize(s string) (string, error) {
	s = norm.NFC.String(s)
	var b strings.Builder
	b.Grow(len(s))
	space := true // true at the start so leading whitespace is dropped
	for _, r := range s {
		switch {
		case r == utf8.RuneError, isInvisible(r):
			continue
		case unicode.IsControl(r) || unicode.IsSpace(r):
			if !space {
				b.WriteByte(' ')
				space = true
			}
		default:
			b.WriteRune(r)
			space = false
		}
	}
	out := strings.TrimRight(b.String(), " ")
	if out == "" {
		return "", ErrEmpty
	}
	if utf8.RuneCountInString(out) > MaxBodyRunes {
		return "", ErrTooLong
	}
	return out, nil
}

// isInvisible reports formatting characters that only hide or reorder text:
// zero-width space, bidi embeddings/overrides/isolates, BOM.
func isInvisible(r rune) bool {
	switch {
	case r == 0x200B, r == 0xFEFF:
		return true
	case r >= 0x202A && r <= 0x202E:
		return true
	case r >= 0x2066 && r <= 0x2069:
		return true
	}
	return false
}

// Filter masks banned words.
type Filter struct{ words [][]rune }

// NewFilter builds a Filter; words are matched case-insensitively. Empty
// entries are ignored.
func NewFilter(words []string) *Filter {
	f := &Filter{}
	for _, w := range words {
		if r := lowerRunes(strings.TrimSpace(w)); len(r) > 0 {
			f.words = append(f.words, r)
		}
	}
	return f
}

func lowerRunes(s string) []rune {
	rs := []rune(s)
	for i, r := range rs {
		rs[i] = unicode.ToLower(r)
	}
	return rs
}

// isWordRune is what makes a word: letters, digits and the marks attached to
// them. Anything else is a word boundary.
func isWordRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsMark(r)
}

// Mask replaces every whole-word occurrence of a banned word with '*' (one per
// character, so the length is unchanged). A word is whole when the characters
// next to it are not letters or digits.
func (f *Filter) Mask(s string) string {
	if f == nil || len(f.words) == 0 || s == "" {
		return s
	}
	orig := []rune(s)
	low := make([]rune, len(orig))
	for i, r := range orig {
		low[i] = unicode.ToLower(r)
	}
	hit := make([]bool, len(orig))
	any := false
	for _, w := range f.words {
		for i := 0; i+len(w) <= len(low); i++ {
			if !slices.Equal(low[i:i+len(w)], w) {
				continue
			}
			if isWordRune(w[0]) && i > 0 && isWordRune(low[i-1]) {
				continue
			}
			if end := i + len(w); isWordRune(w[len(w)-1]) && end < len(low) && isWordRune(low[end]) {
				continue
			}
			for j := i; j < i+len(w); j++ {
				hit[j] = true
			}
			any = true
		}
	}
	if !any {
		return s
	}
	for i, h := range hit {
		if h {
			orig[i] = '*'
		}
	}
	return string(orig)
}

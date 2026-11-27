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

// Normalize prepares a message body: invisible format characters are dropped,
// then NFC form; control characters, newlines, tabs and blank-looking letters
// become spaces, runs of whitespace collapse to one space, and the ends are
// trimmed. An empty result is ErrEmpty; more than MaxBodyRunes characters is
// ErrTooLong.
func Normalize(s string) (string, error) {
	var pre strings.Builder
	pre.Grow(len(s))
	for _, r := range s {
		if r != utf8.RuneError && !isInvisible(r) {
			pre.WriteRune(r)
		}
	}
	s = norm.NFC.String(pre.String())
	var b strings.Builder
	b.Grow(len(s))
	space := true // true at the start so leading whitespace is dropped
	for _, r := range s {
		switch {
		case unicode.IsControl(r) || unicode.IsSpace(r) || isBlankLetter(r):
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

// isInvisible reports format characters (category Cf) that hide or reorder
// text: zero-width spaces and non-joiners, soft hyphen, word joiners, LRM/RLM,
// ALM, bidi controls, BOM, tag characters. The zero-width joiner stays so
// emoji sequences survive.
func isInvisible(r rune) bool {
	return r != 0x200D && unicode.Is(unicode.Cf, r)
}

// isBlankLetter reports letters that render as nothing (Hangul fillers, the
// braille blank); they count as whitespace so they cannot fake a message.
func isBlankLetter(r rune) bool {
	switch r {
	case 0x3164, 0x2800, 0x115F, 0x1160, 0xFFA0:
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
		if r := lowerRunes(strings.TrimSpace(norm.NFC.String(w))); len(r) > 0 {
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

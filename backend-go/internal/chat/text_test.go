package chat_test

import (
	"errors"
	"strings"
	"testing"

	"monarch/backend/internal/chat"
	"monarch/backend/internal/settings"
)

func TestNormalize(t *testing.T) {
	long := strings.Repeat("a", chat.MaxBodyRunes)
	for _, tc := range []struct {
		in, want string
		err      error
	}{
		{"hello", "hello", nil},
		{"  hello   world \n", "hello world", nil},
		{"a\nb\tc\r\nd", "a b c d", nil},
		{"a\x00b\x07c", "a b c", nil},
		{"a​b‮c", "abc", nil},
		{"   \n\t ", "", chat.ErrEmpty},
		{"", "", chat.ErrEmpty},
		{"​", "", chat.ErrEmpty},
		{long, long, nil},
		{long + "b", "", chat.ErrTooLong},
		// 200 characters, many more bytes
		{strings.Repeat("ế", chat.MaxBodyRunes), strings.Repeat("ế", chat.MaxBodyRunes), nil},
		// decomposed e + circumflex + acute composes to one character
		{"ế", "ế", nil},
		// padding is trimmed before the length check
		{" " + long + " ", long, nil},
		{"<b>hi</b> & \"x\"", "<b>hi</b> & \"x\"", nil}, // stored raw, never escaped
	} {
		got, err := chat.Normalize(tc.in)
		if !errors.Is(err, tc.err) || got != tc.want {
			t.Errorf("Normalize(%q) = %q, %v; want %q, %v", tc.in, got, err, tc.want, tc.err)
		}
	}
}

func TestFilterMask(t *testing.T) {
	f := chat.NewFilter(settings.DefaultChatBannedWords)
	for _, tc := range []struct{ in, want string }{
		{"hello world", "hello world"},
		{"fuck you", "**** you"},
		{"FUCK you", "**** you"},
		{"Fucking hell", "******* hell"},
		{"what the shit.", "what the ****."},
		{"vcl quá", "*** quá"},
		{"Đm mày", "** mày"},
		{"đ m", "đ m"},
		{"ĐỊT", "***"},
		// whole words only
		{"classic assassin", "classic assassin"},
		{"vlog", "vlog"},
		{"shitake", "shitake"},
		{"bitch2", "bitch2"},
		{"2fuck", "2fuck"},
		// punctuation and the string ends are boundaries
		{"(vl)", "(**)"},
		{"vl", "**"},
		{"shit,fuck;bitch", "****,****;*****"},
		// same length, many words, mixed script
		{"đéo biết, fuck", "*** biết, ****"},
	} {
		if got := f.Mask(tc.in); got != tc.want {
			t.Errorf("Mask(%q) = %q, want %q", tc.in, got, tc.want)
		}
		if len([]rune(f.Mask(tc.in))) != len([]rune(tc.in)) {
			t.Errorf("Mask(%q) changed the length", tc.in)
		}
	}
}

func TestFilterEdgeCases(t *testing.T) {
	var nilF *chat.Filter
	if nilF.Mask("fuck") != "fuck" {
		t.Fatal("nil filter must not mask")
	}
	if chat.NewFilter(nil).Mask("fuck") != "fuck" {
		t.Fatal("empty filter must not mask")
	}
	f := chat.NewFilter([]string{"", "  ", "Bad Word", "x"})
	if got := f.Mask("a bad word b X"); got != "a ******** b *" {
		t.Fatalf("multi-word / blank entries: %q", got)
	}
}

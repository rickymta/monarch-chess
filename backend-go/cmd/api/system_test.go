package main

import "testing"

func TestParseSystemArgs(t *testing.T) {
	ok := map[string]systemAction{
		"maintenance on --message hi": {kind: "maintenance", enabled: true, message: "hi"},
		"maintenance off":             {kind: "maintenance"},
		"banner --message x":          {kind: "banner", message: "x"},
		"banner":                      {kind: "banner"},
	}
	split := func(s string) []string {
		var out []string
		cur := ""
		for _, r := range s {
			if r == ' ' {
				out = append(out, cur)
				cur = ""
			} else {
				cur += string(r)
			}
		}
		return append(out, cur)
	}
	for in, want := range ok {
		got, err := parseSystemArgs(split(in))
		if err != nil || got != want {
			t.Errorf("%q: got %+v, %v; want %+v", in, got, err, want)
		}
	}
	for _, in := range []string{"", "maintenance", "maintenance maybe", "nope", "banner extra", "maintenance on --bad"} {
		var args []string
		if in != "" {
			args = split(in)
		}
		if _, err := parseSystemArgs(args); err == nil {
			t.Errorf("%q: expected error", in)
		}
	}
}

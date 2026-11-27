package game_test

import (
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/game"
	"monarch/backend/internal/store"
)

func tstz(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func TestPGN(t *testing.T) {
	// 20:00 UTC on the 27th is already the 28th in Vietnam.
	started := time.Date(2026, 11, 27, 20, 0, 0, 0, time.UTC)
	created := time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)
	alice, bob := &store.User{DisplayName: "Alice"}, &store.User{DisplayName: `Bo"b`}
	mate := []store.GameMove{{Ply: 0, San: "f3"}, {Ply: 1, San: "e5"}, {Ply: 2, San: "g4"}, {Ply: 3, San: "Qh4#"}}

	long := make([]store.GameMove, 0, 40)
	for i := 0; i < 40; i++ {
		long = append(long, store.GameMove{Ply: int32(i), San: "Nf3"})
	}

	tests := []struct {
		name  string
		g     store.Game
		moves []store.GameMove
		full  string   // exact expected document, when set
		want  []string // substrings, in order
		not   []string
	}{
		{
			name: "fools mate",
			g: store.Game{
				InitialSeconds: 180, Status: "finished", Result: pgtype.Text{String: "0-1", Valid: true},
				Termination: pgtype.Text{String: "checkmate", Valid: true}, StartedAt: tstz(started), CreatedAt: tstz(created),
			},
			moves: mate,
			full: "[Event \"Monarch online\"]\n[Site \"?\"]\n[Date \"2026.11.28\"]\n[White \"Alice\"]\n" +
				"[Black \"Bo\\\"b\"]\n[Result \"0-1\"]\n[TimeControl \"180+0\"]\n[Termination \"normal\"]\n" +
				"\n1. f3 e5 2. g4 Qh4# 0-1\n",
		},
		{
			name: "unlimited, not started, aborted",
			g: store.Game{
				Status: "aborted", Termination: pgtype.Text{String: "aborted", Valid: true}, CreatedAt: tstz(created),
			},
			want: []string{"[Date \"2026.11.27\"]\n", "[Result \"*\"]\n", "[TimeControl \"-\"]\n", "\n*\n"},
		},
		{
			name: "active game",
			g: store.Game{
				InitialSeconds: 300, IncrementSeconds: 3, Status: "active", StartedAt: tstz(started), CreatedAt: tstz(created),
			},
			moves: mate[:3],
			want:  []string{"[Result \"*\"]\n", "[TimeControl \"300+3\"]\n", "[Termination \"unterminated\"]\n", "\n1. f3 e5 2. g4 *\n"},
		},
		{
			name: "annulled finished game has no result",
			g: store.Game{
				Status: "finished", Result: pgtype.Text{String: "1-0", Valid: true},
				Termination: pgtype.Text{String: "annulled", Valid: true}, CreatedAt: tstz(created),
			},
			moves: mate[:2],
			want:  []string{"[Result \"*\"]\n", "1. f3 e5 *\n"},
			not:   []string{"1-0"},
		},
		{
			name: "wraps at 80 columns",
			g: store.Game{
				InitialSeconds: 60, Status: "finished", Result: pgtype.Text{String: "1/2-1/2", Valid: true},
				Termination: pgtype.Text{String: "agreement", Valid: true}, CreatedAt: tstz(created),
			},
			moves: long,
			want:  []string{"[Result \"1/2-1/2\"]\n", "1/2-1/2\n"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := game.PGN(tc.g, alice, bob, tc.moves)
			if tc.full != "" && got != tc.full {
				t.Fatalf("PGN =\n%q\nwant\n%q", got, tc.full)
			}
			pos := 0
			for _, w := range tc.want {
				i := strings.Index(got[pos:], w)
				if i < 0 {
					t.Fatalf("missing %q (in order) in:\n%s", w, got)
				}
				pos += i + len(w)
			}
			for _, n := range tc.not {
				if strings.Contains(got, n) {
					t.Fatalf("unexpected %q in:\n%s", n, got)
				}
			}
			if !strings.HasSuffix(got, "\n") {
				t.Fatalf("no trailing newline: %q", got)
			}
		})
	}

	t.Run("line length", func(t *testing.T) {
		got := game.PGN(tests[4].g, alice, bob, long)
		body := got[strings.Index(got, "\n\n")+2:]
		for _, line := range strings.Split(strings.TrimRight(body, "\n"), "\n") {
			if len(line) > 80 {
				t.Fatalf("line of %d chars: %q", len(line), line)
			}
		}
		if strings.Count(body, "\n") < 2 {
			t.Fatalf("movetext not wrapped:\n%s", body)
		}
	})

	t.Run("missing players", func(t *testing.T) {
		got := game.PGN(tests[1].g, nil, nil, nil)
		if !strings.Contains(got, "[White \"?\"]") || !strings.Contains(got, "[Black \"?\"]") {
			t.Fatalf("got:\n%s", got)
		}
	})
}

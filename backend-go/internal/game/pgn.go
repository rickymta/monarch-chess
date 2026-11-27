package game

import (
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/store"
)

var vnLoc = func() *time.Location {
	l, err := time.LoadLocation("Asia/Ho_Chi_Minh")
	if err != nil {
		return time.FixedZone("ICT", 7*3600)
	}
	return l
}()

const pgnLineWidth = 80

// pgnTermination maps a stored termination to the PGN Termination tag.
func pgnTermination(g store.Game) string {
	switch g.Termination.String {
	case "timeout":
		return "time forfeit"
	case "abandon", "aborted":
		return "abandoned"
	case "annulled":
		return "adjudication"
	case "":
		return "unterminated"
	}
	return "normal"
}

// pgnResult is the game result token; unfinished and annulled games are "*".
func pgnResult(g store.Game) string {
	if g.Status != "finished" || g.Termination.String == "annulled" {
		return "*"
	}
	switch g.Result.String {
	case "1-0", "0-1", "1/2-1/2":
		return g.Result.String
	}
	return "*"
}

func pgnTag(name, value string) string {
	value = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", " ", "\r", " ").Replace(value)
	return fmt.Sprintf("[%s \"%s\"]\n", name, value)
}

func pgnName(u *store.User) string {
	if u == nil || u.DisplayName == "" {
		return "?"
	}
	return u.DisplayName
}

func pgnDate(g store.Game) string {
	var t pgtype.Timestamptz
	switch {
	case g.StartedAt.Valid:
		t = g.StartedAt
	default:
		t = g.CreatedAt
	}
	if !t.Valid {
		return "????.??.??"
	}
	return t.Time.In(vnLoc).Format("2006.01.02")
}

// PGN renders a game as a PGN document: seven-tag-style headers, SAN movetext
// numbered and wrapped at 80 columns, and the result token.
func PGN(g store.Game, white, black *store.User, moves []store.GameMove) string {
	result := pgnResult(g)
	tc := "-"
	if g.InitialSeconds != 0 || g.IncrementSeconds != 0 {
		tc = fmt.Sprintf("%d+%d", g.InitialSeconds, g.IncrementSeconds)
	}
	var b strings.Builder
	b.WriteString(pgnTag("Event", "Monarch online"))
	b.WriteString(pgnTag("Site", "?"))
	b.WriteString(pgnTag("Date", pgnDate(g)))
	b.WriteString(pgnTag("White", pgnName(white)))
	b.WriteString(pgnTag("Black", pgnName(black)))
	b.WriteString(pgnTag("Result", result))
	b.WriteString(pgnTag("TimeControl", tc))
	b.WriteString(pgnTag("Termination", pgnTermination(g)))
	b.WriteString("\n")

	tokens := make([]string, 0, len(moves)*3/2+1)
	for i, m := range moves {
		if i%2 == 0 {
			tokens = append(tokens, fmt.Sprintf("%d.", i/2+1))
		}
		tokens = append(tokens, m.San)
	}
	tokens = append(tokens, result)
	line := 0
	for _, tok := range tokens {
		switch {
		case line == 0:
		case line+1+len(tok) > pgnLineWidth:
			b.WriteString("\n")
			line = 0
		default:
			b.WriteString(" ")
			line++
		}
		b.WriteString(tok)
		line += len(tok)
	}
	b.WriteString("\n")
	return b.String()
}

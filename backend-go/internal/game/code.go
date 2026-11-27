package game

import (
	"crypto/rand"
	"fmt"
	"strings"
)

const (
	codeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
	codeLen      = 8
)

// NormalizeCode upper-cases a room code and drops spaces and dashes.
func NormalizeCode(s string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(s) {
		if r == ' ' || r == '-' || r == '\t' {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// randIndex returns a uniform random int in [0, n).
func randIndex(n int) (int, error) {
	// Rejection sampling over one byte keeps the distribution uniform.
	limit := 256 - 256%n
	var buf [1]byte
	for {
		if _, err := rand.Read(buf[:]); err != nil {
			return 0, fmt.Errorf("random: %w", err)
		}
		if int(buf[0]) < limit {
			return int(buf[0]) % n, nil
		}
	}
}

// newRoomCode returns a fresh room code from crypto/rand.
func newRoomCode() (string, error) {
	out := make([]byte, codeLen)
	for i := range out {
		j, err := randIndex(len(codeAlphabet))
		if err != nil {
			return "", err
		}
		out[i] = codeAlphabet[j]
	}
	return string(out), nil
}

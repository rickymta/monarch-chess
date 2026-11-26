package auth

import (
	"bytes"
	"testing"
)

func TestTokenHash(t *testing.T) {
	raw, hash, err := NewToken()
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) != 43 {
		t.Fatalf("len(raw)=%d", len(raw))
	}
	if !bytes.Equal(HashToken(raw), hash) || len(hash) != 32 {
		t.Fatal("hash mismatch")
	}
	raw2, _, _ := NewToken()
	if raw == raw2 {
		t.Fatal("tokens must differ")
	}
}

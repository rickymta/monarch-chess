package auth

import (
	"strings"
	"testing"
)

func TestHashAndCheck(t *testing.T) {
	h1, err := HashPassword("correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h1, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Fatalf("unexpected format: %s", h1)
	}
	ok, err := CheckPassword(h1, "correct horse")
	if err != nil || !ok {
		t.Fatalf("expected match, got %v %v", ok, err)
	}
	ok, err = CheckPassword(h1, "wrong")
	if err != nil || ok {
		t.Fatalf("expected mismatch, got %v %v", ok, err)
	}
	h2, _ := HashPassword("correct horse")
	if h1 == h2 {
		t.Fatal("hashes of same password must differ")
	}
}

func TestCheckRejectsMalformed(t *testing.T) {
	for _, s := range []string{"plain", "$argon2id$v=19$m=x,t=2,p=1$AAAA$AAAA", "$bcrypt$v=19$m=1,t=1,p=1$AAAA$AAAA"} {
		if _, err := CheckPassword(s, "x"); err == nil {
			t.Fatalf("expected error for %q", s)
		}
	}
}

func TestDummyCheck(t *testing.T) { DummyCheck("whatever") }

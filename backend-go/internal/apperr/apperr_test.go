package apperr

import (
	"errors"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestFromDB(t *testing.T) {
	cases := []struct {
		name string
		err  error
		code connect.Code
		msg  string
	}{
		{"email", &pgconn.PgError{Code: "23505", ConstraintName: "users_email_key"}, connect.CodeAlreadyExists, MsgEmailTaken},
		{"name", &pgconn.PgError{Code: "23505", ConstraintName: "users_display_name_key"}, connect.CodeAlreadyExists, MsgNameTaken},
		{"other constraint", &pgconn.PgError{Code: "23505", ConstraintName: "x"}, connect.CodeInternal, MsgInternal},
		{"other", errors.New("boom"), connect.CodeInternal, MsgInternal},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var ce *connect.Error
			if !errors.As(FromDB(c.err), &ce) {
				t.Fatal("not a connect error")
			}
			if ce.Code() != c.code || ce.Message() != c.msg {
				t.Fatalf("got %v %q", ce.Code(), ce.Message())
			}
		})
	}
}

func TestBannedMessage(t *testing.T) {
	e := Banned(time.Date(2027, 1, 2, 8, 4, 0, 0, time.UTC), "spam")
	if e.Code() != connect.CodePermissionDenied {
		t.Fatalf("code=%v", e.Code())
	}
	want := "Tài khoản đã bị khoá đến 02/01/2027 15:04 (giờ Việt Nam). Lý do: spam"
	if e.Message() != want {
		t.Fatalf("got %q", e.Message())
	}
	p := Banned(Permanent, "x")
	if !strings.Contains(p.Message(), "khoá vĩnh viễn. Lý do: x") {
		t.Fatalf("got %q", p.Message())
	}
	if !IsPermanent(Permanent) || IsPermanent(time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatal("IsPermanent")
	}
}

func TestRateLimited(t *testing.T) {
	cases := map[time.Duration]string{
		0:                       "1",
		500 * time.Millisecond:  "1",
		1500 * time.Millisecond: "2",
		3 * time.Second:         "3",
	}
	for d, n := range cases {
		e := RateLimited(d)
		if e.Code() != connect.CodeResourceExhausted {
			t.Fatal("code")
		}
		want := "Bạn thao tác quá nhanh. Vui lòng thử lại sau " + n + " giây."
		if e.Message() != want {
			t.Fatalf("%v: %q", d, e.Message())
		}
	}
}

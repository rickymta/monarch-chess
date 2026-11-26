package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"monarch/backend/internal/admin"
	"monarch/backend/internal/config"
	"monarch/backend/internal/platform/db"
	"monarch/backend/internal/store"
)

const adminUsage = "usage: api admin create --email E --name N [--generate-password] | api admin promote --email E"

// adminCmd runs the offline admin subcommands. They need only the database.
func adminCmd(args []string, stdin io.Reader, stdout io.Writer) error {
	if len(args) == 0 {
		return errors.New(adminUsage)
	}
	sub, rest := args[0], args[1:]
	fs := flag.NewFlagSet("admin "+sub, flag.ContinueOnError)
	email := fs.String("email", "", "user email")
	var name *string
	var gen *bool
	switch sub {
	case "create":
		name = fs.String("name", "", "display name")
		gen = fs.Bool("generate-password", false, "generate a random password and print it once")
	case "promote":
	default:
		return fmt.Errorf("unknown admin command %q\n%s", sub, adminUsage)
	}
	if err := fs.Parse(rest); err != nil {
		return err
	}
	if *email == "" {
		return errors.New("--email is required")
	}
	if sub == "create" && *name == "" {
		return errors.New("--name is required")
	}

	var password string
	if sub == "create" {
		if *gen {
			password = admin.GeneratePassword()
		} else {
			line, err := bufio.NewReader(stdin).ReadString('\n')
			if err != nil && (!errors.Is(err, io.EOF) || line == "") {
				return errors.New("đọc mật khẩu từ stdin thất bại: cần 1 dòng mật khẩu hoặc dùng --generate-password")
			}
			password = strings.TrimRight(line, "\r\n")
		}
	}

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	ctx := context.Background()
	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	q := store.New(pool)

	if sub == "promote" {
		if err := admin.Promote(ctx, q, *email); err != nil {
			return err
		}
		fmt.Fprintf(stdout, "Đã nâng %s lên admin.\n", *email)
		return nil
	}
	u, err := admin.CreateAdmin(ctx, q, *email, *name, password)
	if err != nil {
		return err
	}
	fmt.Fprintf(stdout, "Đã tạo admin %s (%s).\n", u.Email, u.DisplayName)
	if *gen {
		fmt.Fprintf(stdout, "Mật khẩu (chỉ hiện một lần): %s\n", password)
	}
	return nil
}

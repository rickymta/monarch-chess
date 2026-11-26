// Command migrate runs embedded goose migrations: migrate up|down|status|seed.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"monarch/backend/db/assetseed"
	"monarch/backend/db/migrations"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "migrate:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: migrate up|down|status|seed")
	}
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		url = "postgres://monarch:monarch@postgres:5432/monarch?sslmode=disable"
	}
	db, err := sql.Open("pgx", url)
	if err != nil {
		return err
	}
	defer db.Close()

	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	ctx := context.Background()
	switch args[0] {
	case "seed":
		return assetseed.Apply(ctx, db)
	case "up":
		return goose.UpContext(ctx, db, ".")
	case "down":
		return goose.DownContext(ctx, db, ".")
	case "status":
		return goose.StatusContext(ctx, db, ".")
	default:
		return fmt.Errorf("unknown command %q (want up|down|status|seed)", args[0])
	}
}

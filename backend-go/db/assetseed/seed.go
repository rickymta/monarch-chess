// Package assetseed imports the bundled catalog without overwriting CMS changes.
package assetseed

import (
	"context"
	"database/sql"
	_ "embed"
)

//go:embed catalog.json
var catalog string

func Apply(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(ctx, `INSERT INTO catalog_items(id,kind,name,price,sort_order,is_default)
        SELECT id,kind,name,price,sort_order,is_default FROM jsonb_to_recordset($1::jsonb)
        AS s(id text,kind text,name text,price int,sort_order int,is_default boolean)
        ON CONFLICT (id) DO NOTHING`, catalog)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO asset_versions(item_id,version,format,manifest)
        SELECT id,version,format,manifest FROM jsonb_to_recordset($1::jsonb)
        AS s(id text,version int,format text,manifest jsonb)
        ON CONFLICT (item_id,version) DO NOTHING`, catalog)
	if err != nil {
		return err
	}
	return tx.Commit()
}

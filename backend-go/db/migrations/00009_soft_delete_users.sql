-- +goose Up
-- Soft delete: a deleted account keeps its row (FKs, ledger, audit) but is
-- hidden from every public surface and can no longer sign in.
ALTER TABLE users ADD COLUMN deleted_at timestamptz;

CREATE INDEX users_deleted_idx ON users (deleted_at DESC, id DESC) WHERE deleted_at IS NOT NULL;

-- +goose Down
DROP INDEX users_deleted_idx;
ALTER TABLE users DROP COLUMN deleted_at;

-- +goose Up
ALTER TABLE games ADD COLUMN source text NOT NULL DEFAULT 'room' CHECK (source IN ('room','queue'));
CREATE INDEX games_live_idx ON games(started_at DESC, id) WHERE status = 'active' AND source = 'queue';
CREATE INDEX rating_changes_user_created_idx ON rating_changes(user_id, created_at);

-- +goose Down
DROP INDEX rating_changes_user_created_idx;
DROP INDEX games_live_idx;
ALTER TABLE games DROP COLUMN source;

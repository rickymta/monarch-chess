-- +goose Up
ALTER TABLE games ADD COLUMN source text NOT NULL DEFAULT 'room' CHECK (source IN ('room','queue'));
CREATE INDEX games_live_idx ON games(started_at DESC, id) WHERE status = 'active' AND source = 'queue';
CREATE INDEX rating_changes_user_created_idx ON rating_changes(user_id, created_at);

CREATE TABLE reports (
    id uuid PRIMARY KEY,
    reporter_id uuid NOT NULL REFERENCES users(id),
    target_id uuid NOT NULL REFERENCES users(id),
    game_id uuid REFERENCES games(id),
    reason text NOT NULL CHECK (reason IN ('cheating','abuse','stalling','other')),
    details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
    created_at timestamptz NOT NULL,
    handled_at timestamptz,
    handled_by uuid REFERENCES users(id),
    CHECK (reporter_id <> target_id)
);
CREATE UNIQUE INDEX reports_open_once ON reports(reporter_id, target_id, COALESCE(game_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'open';
CREATE INDEX reports_status_created_idx ON reports(status, created_at DESC);

-- +goose Down
DROP TABLE reports;
DROP INDEX rating_changes_user_created_idx;
DROP INDEX games_live_idx;
ALTER TABLE games DROP COLUMN source;

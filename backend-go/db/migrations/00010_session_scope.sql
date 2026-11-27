-- +goose Up
-- Session scope: the web app and the admin app keep separate logins, so every
-- session belongs to exactly one of them. Existing sessions become 'player'.
ALTER TABLE sessions ADD COLUMN scope text NOT NULL DEFAULT 'player'
    CONSTRAINT sessions_scope_check CHECK (scope IN ('player', 'admin'));

-- +goose Down
-- Admin sessions would turn into player sessions: end them instead.
UPDATE sessions SET revoked_at = now() WHERE scope = 'admin' AND revoked_at IS NULL;
ALTER TABLE sessions DROP COLUMN scope;

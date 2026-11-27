-- +goose Up
CREATE TABLE admin_audit_log (
    id uuid PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES users(id),
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text NOT NULL,
    before jsonb,
    after jsonb,
    reason text NOT NULL DEFAULT '',
    ip inet,
    created_at timestamptz NOT NULL
);

CREATE INDEX admin_audit_log_created_idx ON admin_audit_log (created_at DESC, id DESC);
CREATE INDEX admin_audit_log_actor_idx ON admin_audit_log (actor_id, created_at DESC);
CREATE INDEX admin_audit_log_target_idx ON admin_audit_log (target_type, target_id, created_at DESC);
CREATE INDEX admin_audit_log_action_idx ON admin_audit_log (action, created_at DESC);

-- +goose StatementBegin
CREATE FUNCTION admin_audit_log_reject_change() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'admin_audit_log is append-only';
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER admin_audit_log_append_only
    BEFORE UPDATE OR DELETE ON admin_audit_log
    FOR EACH ROW EXECUTE FUNCTION admin_audit_log_reject_change();

CREATE TRIGGER admin_audit_log_no_truncate
    BEFORE TRUNCATE ON admin_audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION admin_audit_log_reject_change();

-- A permanent ban stores until = 'infinity', like users.banned_until.
CREATE TABLE bans (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id),
    banned_by uuid NOT NULL REFERENCES users(id),
    reason text NOT NULL,
    until timestamptz NOT NULL,
    created_at timestamptz NOT NULL,
    lifted_at timestamptz,
    lifted_by uuid REFERENCES users(id),
    lift_reason text
);

CREATE INDEX bans_user_created_idx ON bans (user_id, created_at DESC);

ALTER TABLE rating_changes ADD COLUMN annulled_at timestamptz;

CREATE INDEX games_created_idx ON games (created_at DESC, id DESC);
CREATE INDEX reports_target_created_idx ON reports (target_id, created_at DESC);
CREATE INDEX users_created_idx ON users (created_at DESC, id DESC);
CREATE INDEX progression_outbox_created_idx ON progression_outbox (created_at DESC);

ALTER TABLE reports ADD COLUMN note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000);

-- +goose Down
ALTER TABLE reports DROP COLUMN note;
DROP INDEX progression_outbox_created_idx;
DROP INDEX users_created_idx;
DROP INDEX reports_target_created_idx;
DROP INDEX games_created_idx;
ALTER TABLE rating_changes DROP COLUMN annulled_at;
DROP TABLE bans;
DROP TRIGGER admin_audit_log_no_truncate ON admin_audit_log;
DROP TRIGGER admin_audit_log_append_only ON admin_audit_log;
DROP FUNCTION admin_audit_log_reject_change();
DROP TABLE admin_audit_log;

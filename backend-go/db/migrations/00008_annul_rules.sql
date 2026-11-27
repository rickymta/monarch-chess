-- +goose Up
-- Set on the active rating_changes of a user and category when an admin resets
-- that rating. Annulling such a game must not give its Elo delta back: the
-- reset rating no longer contains it.
ALTER TABLE rating_changes ADD COLUMN superseded_at timestamptz;

-- Lets the daily win cap and the points-issued chart find the annul rows that
-- cancel a game_win row (same user, same ref).
CREATE INDEX point_transactions_ref_idx ON point_transactions (ref) WHERE reason IN ('game_win', 'annul');

-- +goose Down
DROP INDEX point_transactions_ref_idx;
ALTER TABLE rating_changes DROP COLUMN superseded_at;

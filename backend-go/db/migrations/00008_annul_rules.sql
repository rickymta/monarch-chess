-- +goose Up
-- Last time an admin reset this rating category. Annulling a game that ended
-- before the reset must not give the old Elo delta back.
ALTER TABLE ratings ADD COLUMN reset_at timestamptz;

-- Lets the daily win cap and the points-issued chart find the annul rows that
-- cancel a game_win row (same user, same ref).
CREATE INDEX point_transactions_ref_idx ON point_transactions (ref) WHERE reason IN ('game_win', 'annul');

-- +goose Down
DROP INDEX point_transactions_ref_idx;
ALTER TABLE ratings DROP COLUMN reset_at;

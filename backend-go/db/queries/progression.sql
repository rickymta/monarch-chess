-- name: ListDueProgressionOutbox :many
SELECT game_id, kind, attempts FROM progression_outbox
WHERE processed_at IS NULL AND attempts < @max_attempts::int AND next_attempt_at <= @now
ORDER BY next_attempt_at, game_id, kind
LIMIT 50;

-- name: LockProgressionOutbox :one
SELECT * FROM progression_outbox
WHERE game_id = @game_id AND kind = @kind AND processed_at IS NULL AND attempts < @max_attempts::int AND next_attempt_at <= @now
FOR NO KEY UPDATE SKIP LOCKED;

-- name: MarkProgressionProcessed :exec
UPDATE progression_outbox SET processed_at = @now
WHERE game_id = @game_id AND kind = @kind;

-- name: FailProgressionOutbox :one
UPDATE progression_outbox
SET attempts = attempts + 1, last_error = @last_error, next_attempt_at = @next_attempt_at
WHERE game_id = @game_id AND kind = @kind AND processed_at IS NULL
RETURNING attempts;

-- name: GetFinishOutboxState :one
SELECT (processed_at IS NOT NULL)::boolean AS processed FROM progression_outbox
WHERE game_id = @game_id AND kind = 'finish';

-- name: LockPendingFinishOutbox :one
SELECT game_id FROM progression_outbox
WHERE game_id = @game_id AND kind = 'finish' AND processed_at IS NULL
FOR NO KEY UPDATE SKIP LOCKED;

-- name: SumUserXPSince :one
SELECT COALESCE(sum(xp), 0)::bigint AS total FROM xp_awards
WHERE user_id = @user_id AND created_at >= @since;

-- name: InsertXPAward :execrows
INSERT INTO xp_awards (game_id, user_id, xp, created_at)
VALUES (@game_id, @user_id, @xp, @now)
ON CONFLICT (game_id, user_id) DO NOTHING;

-- name: AddUserXP :one
UPDATE users SET xp = xp + @xp WHERE id = @id RETURNING xp;

-- name: GetSeason :one
SELECT * FROM seasons WHERE id = @id;

-- name: GetSeasonForShare :one
SELECT * FROM seasons WHERE id = @id FOR SHARE;

-- name: DeferProgressionOutbox :exec
UPDATE progression_outbox SET next_attempt_at = @next_attempt_at
WHERE game_id = @game_id AND kind = @kind AND processed_at IS NULL;

-- name: GetActiveSeason :one
SELECT * FROM seasons WHERE status = 'active';

-- name: InsertActiveSeason :exec
INSERT INTO seasons (id, starts_at, ends_at, status)
VALUES (@id, @starts_at, @ends_at, 'active')
ON CONFLICT DO NOTHING;

-- name: InsertNextSeason :exec
-- Strict insert for the rollover: a conflict must fail the transaction.
INSERT INTO seasons (id, starts_at, ends_at, status)
VALUES (@id, @starts_at, @ends_at, 'active');

-- name: ListSeasonRanksForUser :many
SELECT * FROM season_ranks WHERE season_id = @season_id AND user_id = @user_id;

-- name: LockSeasonRank :one
SELECT * FROM season_ranks
WHERE season_id = @season_id AND user_id = @user_id AND category = @category
FOR NO KEY UPDATE;

-- name: GetPriorSeasonPoints :one
SELECT points FROM season_ranks
WHERE user_id = @user_id AND category = @category AND season_id = @prev_season_id;

-- name: UpsertSeasonRank :exec
INSERT INTO season_ranks (season_id, user_id, category, points, peak_points, start_points, games, updated_at)
VALUES (@season_id, @user_id, @category, @points::int, GREATEST(@points::int, @start_points::int), @start_points::int, 1, @now)
ON CONFLICT (season_id, user_id, category) DO UPDATE SET
    points = EXCLUDED.points,
    peak_points = GREATEST(season_ranks.peak_points, EXCLUDED.points),
    games = season_ranks.games + 1,
    updated_at = EXCLUDED.updated_at;

-- name: CountRankChangesSince :one
SELECT count(*) FROM rank_changes
WHERE user_id = @user_id AND opponent_id = @opponent_id AND category = @category
  AND annulled_at IS NULL AND created_at >= @since AND game_id <> @game_id;

-- name: InsertRankChange :execrows
INSERT INTO rank_changes (game_id, user_id, opponent_id, season_id, category, points_before, delta, points_after, created_at)
VALUES (@game_id, @user_id, @opponent_id, @season_id, @category, @points_before, @delta, @points_after, @created_at)
ON CONFLICT (game_id, user_id) DO NOTHING;

-- name: GetSeasonForUpdate :one
SELECT * FROM seasons WHERE id = @id FOR NO KEY UPDATE;

-- name: LockSeasonUsers :many
SELECT id, banned_until, deleted_at FROM users
WHERE id IN (SELECT user_id FROM season_ranks WHERE season_id = @season_id)
ORDER BY id
FOR NO KEY UPDATE;

-- name: ListSeasonRanks :many
SELECT * FROM season_ranks WHERE season_id = @season_id ORDER BY user_id, category;

-- name: CloseSeason :exec
UPDATE seasons SET status = 'closed', closed_at = @now WHERE id = @id;

-- name: ListAnnulUsers :many
SELECT u.user_id FROM (
    SELECT x.user_id FROM xp_awards x WHERE x.game_id = @game_id AND x.annulled_at IS NULL
    UNION
    SELECT r.user_id FROM rank_changes r WHERE r.game_id = @game_id AND r.annulled_at IS NULL
) u ORDER BY u.user_id;

-- name: ListGameXPAwards :many
SELECT * FROM xp_awards WHERE game_id = @game_id AND annulled_at IS NULL ORDER BY user_id;

-- name: AnnulXPAward :exec
UPDATE xp_awards SET annulled_at = @now WHERE game_id = @game_id AND user_id = @user_id;

-- name: SubUserXP :one
UPDATE users SET xp = GREATEST(0, xp - @xp) WHERE id = @id RETURNING xp;

-- name: ListGameRankChanges :many
SELECT * FROM rank_changes WHERE game_id = @game_id AND annulled_at IS NULL ORDER BY user_id;

-- name: AnnulRankChange :exec
UPDATE rank_changes SET annulled_at = @now WHERE game_id = @game_id AND user_id = @user_id;

-- name: MaxLiveRankPoints :one
SELECT GREATEST(@fallback::int, @points::int, COALESCE(max(points_after), @fallback::int))::int AS peak FROM rank_changes
WHERE season_id = @season_id AND user_id = @user_id AND category = @category AND annulled_at IS NULL;

-- name: ReverseSeasonRank :exec
UPDATE season_ranks SET points = @points, peak_points = @peak_points, games = GREATEST(0, games - 1), updated_at = @now
WHERE season_id = @season_id AND user_id = @user_id AND category = @category;

-- name: ListActiveGrantRefs :many
SELECT DISTINCT ref FROM item_grants
WHERE user_id = @user_id AND revoked_at IS NULL AND starts_with(ref, @prefix::text)
ORDER BY ref;

-- name: AdminListOutbox :many
-- @filter is 'failed', 'pending' or 'all'; failed means given up (attempts >= @max_attempts).
SELECT * FROM progression_outbox
WHERE @filter::text = 'all'
   OR (processed_at IS NULL AND (
        (@filter::text = 'failed' AND attempts >= @max_attempts::int)
     OR (@filter::text = 'pending' AND attempts < @max_attempts::int)))
ORDER BY created_at DESC, game_id, kind
LIMIT @page_limit OFFSET @page_offset;

-- name: AdminCountOutbox :one
SELECT count(*) FROM progression_outbox
WHERE @filter::text = 'all'
   OR (processed_at IS NULL AND (
        (@filter::text = 'failed' AND attempts >= @max_attempts::int)
     OR (@filter::text = 'pending' AND attempts < @max_attempts::int)));

-- name: AdminLockOutboxRow :one
SELECT * FROM progression_outbox
WHERE game_id = @game_id AND kind = @kind
FOR NO KEY UPDATE;

-- name: AdminRetryOutbox :one
-- Resets the attempt counter but keeps last_error for the operator.
UPDATE progression_outbox SET attempts = 0, next_attempt_at = @now
WHERE game_id = @game_id AND kind = @kind AND processed_at IS NULL
RETURNING *;

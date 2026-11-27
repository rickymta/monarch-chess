-- name: CountActiveGames :one
SELECT count(*) FROM games WHERE status = 'active';

-- name: StatsSignupsByDay :many
SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, count(*)::bigint AS value
FROM users
WHERE created_at >= @from_ts AND created_at < @to_ts
GROUP BY 1;

-- name: StatsGamesByDay :many
SELECT (ended_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, count(*)::bigint AS value
FROM games
WHERE status = 'finished' AND ended_at >= @from_ts AND ended_at < @to_ts
GROUP BY 1;

-- name: StatsPointsIssuedByDay :many
SELECT (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, COALESCE(sum(w.delta), 0)::bigint AS value
FROM point_transactions w
WHERE w.delta > 0 AND w.created_at >= @from_ts AND w.created_at < @to_ts
  -- wins of annulled games were given back, so they are not points issued
  AND NOT (w.reason = 'game_win' AND EXISTS (
    SELECT 1 FROM point_transactions a
    WHERE a.user_id = w.user_id AND a.reason = 'annul' AND a.ref = w.ref))
GROUP BY 1;

-- name: StatsPointsSpentByDay :many
SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, COALESCE(sum(-delta), 0)::bigint AS value
FROM point_transactions
WHERE reason = 'purchase' AND created_at >= @from_ts AND created_at < @to_ts
GROUP BY 1;

-- name: ListEloLeaderboard :many
SELECT u.id, u.display_name, u.avatar, u.role, u.avatar_appearance, r.rating, r.games
FROM ratings r JOIN users u ON u.id = r.user_id
WHERE r.category = @category
  AND r.games >= @min_games
  AND r.updated_at >= @active_since
  AND u.deleted_at IS NULL
  AND (u.banned_until IS NULL OR u.banned_until <= @now)
ORDER BY r.rating DESC, r.games DESC, r.user_id
LIMIT @row_limit;

-- name: ListSeasonLeaderboard :many
SELECT u.id, u.display_name, u.avatar, u.role, u.avatar_appearance, s.points, s.games
FROM season_ranks s JOIN users u ON u.id = s.user_id
WHERE s.season_id = @season_id
  AND s.category = @category
  AND s.games >= 1
  AND u.deleted_at IS NULL
  AND (u.banned_until IS NULL OR u.banned_until <= @now)
ORDER BY s.points DESC, s.games DESC, s.user_id
LIMIT @row_limit;

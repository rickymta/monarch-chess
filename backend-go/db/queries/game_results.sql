-- name: ListRatingChangesByGames :many
SELECT game_id, user_id, delta FROM rating_changes
WHERE game_id = ANY(@game_ids::uuid[]);

-- name: ListWinPointsByGames :many
SELECT ref, user_id, delta FROM point_transactions
WHERE reason = 'game_win' AND user_id = ANY(@user_ids::uuid[]) AND ref = ANY(@refs::text[]);

-- name: ListXPAwardsForUser :many
SELECT game_id, xp FROM xp_awards
WHERE user_id = @user_id AND game_id = ANY(@game_ids::uuid[]) AND annulled_at IS NULL;

-- name: ListRankChangesForUser :many
SELECT game_id, delta, points_after FROM rank_changes
WHERE user_id = @user_id AND game_id = ANY(@game_ids::uuid[]) AND annulled_at IS NULL;

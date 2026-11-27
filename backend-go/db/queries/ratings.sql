-- name: ListUserRatings :many
SELECT * FROM ratings WHERE user_id = @user_id;

-- name: EnsureRating :exec
INSERT INTO ratings (user_id, category, rating, games, updated_at)
VALUES (@user_id, @category, 1200, 0, @now)
ON CONFLICT (user_id, category) DO NOTHING;

-- name: LockRating :one
SELECT * FROM ratings WHERE user_id = @user_id AND category = @category FOR NO KEY UPDATE;

-- name: UpdateRating :exec
UPDATE ratings SET rating = @rating, games = games + 1, updated_at = @now
WHERE user_id = @user_id AND category = @category;

-- name: InsertRatingChange :exec
INSERT INTO rating_changes (game_id, user_id, category, rating_before, rating_after, delta, created_at)
VALUES (@game_id, @user_id, @category, @rating_before, @rating_after, @delta, @now);


-- name: CountPairRatedGamesSince :one
SELECT count(*) FROM rating_changes rc JOIN games g ON g.id = rc.game_id
WHERE rc.user_id = @user_id AND rc.category = @category AND rc.created_at >= @since
  AND rc.annulled_at IS NULL
  AND (g.white_id = @opponent_id OR g.black_id = @opponent_id);

-- name: ResetRating :exec
UPDATE ratings SET rating = @rating, games = 0, updated_at = @now
WHERE user_id = @user_id AND category = @category;

-- name: ListActiveRatingChanges :many
SELECT * FROM rating_changes WHERE game_id = @game_id AND annulled_at IS NULL ORDER BY user_id;

-- name: RevertRating :exec
UPDATE ratings SET rating = rating - @delta, games = greatest(games - 1, 0), updated_at = @now
WHERE user_id = @user_id AND category = @category;

-- name: AnnulRatingChanges :exec
UPDATE rating_changes SET annulled_at = @now WHERE game_id = @game_id AND annulled_at IS NULL;

-- name: SupersedeRatingChanges :exec
-- Called by ResetRating under the ratings row lock: the live changes of that
-- category are baked into the old rating and must not be reverted by an annul.
UPDATE rating_changes SET superseded_at = @now
WHERE user_id = @user_id AND category = @category AND annulled_at IS NULL AND superseded_at IS NULL;

-- name: IsRatingChangeSuperseded :one
-- Re-read under the ratings row lock (the list read before it can be stale).
SELECT (superseded_at IS NOT NULL)::boolean FROM rating_changes
WHERE game_id = @game_id AND user_id = @user_id AND category = @category;

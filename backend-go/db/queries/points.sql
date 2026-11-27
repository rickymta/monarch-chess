-- name: InsertPointTransaction :exec
INSERT INTO point_transactions (id, user_id, delta, reason, ref, created_by, created_at)
VALUES (@id, @user_id, @delta, @reason, @ref, @created_by, @created_at);

-- name: AddUserPoints :one
UPDATE users SET points = points + @delta WHERE id = @id RETURNING points;

-- name: LockUser :one
SELECT points FROM users WHERE id = @id FOR NO KEY UPDATE;

-- name: SumPointsSince :one
-- Rows of games that were annulled later (an 'annul' row with the same user and
-- ref) are left out, so an annulled win no longer eats the daily cap.
SELECT COALESCE(sum(w.delta), 0)::bigint FROM point_transactions w
WHERE w.user_id = @user_id AND w.reason = @reason AND w.created_at >= @since
  AND NOT EXISTS (
    SELECT 1 FROM point_transactions a
    WHERE a.user_id = w.user_id AND a.reason = 'annul' AND a.ref = w.ref);

-- name: ListGameWinTransactions :many
SELECT * FROM point_transactions WHERE user_id = ANY(@user_ids::uuid[]) AND reason = 'game_win' AND ref = @ref ORDER BY user_id, id;

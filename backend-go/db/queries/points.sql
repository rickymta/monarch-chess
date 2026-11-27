-- name: InsertPointTransaction :exec
INSERT INTO point_transactions (id, user_id, delta, reason, ref, created_by, created_at)
VALUES (@id, @user_id, @delta, @reason, @ref, @created_by, @created_at);

-- name: AddUserPoints :one
UPDATE users SET points = points + @delta WHERE id = @id RETURNING points;

-- name: LockUser :one
SELECT points FROM users WHERE id = @id FOR NO KEY UPDATE;

-- name: SumPointsSince :one
SELECT COALESCE(sum(delta), 0)::bigint FROM point_transactions
WHERE user_id = @user_id AND reason = @reason AND created_at >= @since;

-- name: ListGameWinTransactions :many
SELECT * FROM point_transactions WHERE user_id = ANY(@user_ids::uuid[]) AND reason = 'game_win' AND ref = @ref ORDER BY user_id, id;

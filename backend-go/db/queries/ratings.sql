-- name: ListUserRatings :many
SELECT * FROM ratings WHERE user_id = @user_id;

-- name: InsertRoom :one
INSERT INTO games (
    id, code, creator_id, white_id, black_id, initial_seconds, increment_seconds, category, rated,
    status, fen, ply, white_ms, black_ms, deadline_at,
    white_pieces3d, white_pieces2d, black_pieces3d, black_pieces2d, board,
    version, created_at, updated_at
) VALUES (
    @id, @code, @creator_id, @white_id, @black_id, @initial_seconds, @increment_seconds, @category, @rated,
    'waiting', @fen, 0, @white_ms, @black_ms, @deadline_at,
    @white_pieces3d, @white_pieces2d, @black_pieces3d, @black_pieces2d, @board,
    1, @now, @now
)
ON CONFLICT ON CONSTRAINT games_code_key DO NOTHING
RETURNING *;

-- name: GetGameByID :one
SELECT * FROM games WHERE id = @id;

-- name: LockGameByCode :one
SELECT * FROM games WHERE code = @code FOR UPDATE;

-- name: LockUserRow :one
SELECT * FROM users WHERE id = @id FOR UPDATE;

-- name: SetUserCurrentGame :exec
UPDATE users SET current_game_id = sqlc.narg('game_id') WHERE id = @id;

-- name: GetUserCurrentGame :one
SELECT current_game_id FROM users WHERE id = @id;

-- name: StartRoomGame :one
UPDATE games SET
    white_id = @white_id,
    black_id = @black_id,
    white_pieces3d = @white_pieces3d,
    white_pieces2d = @white_pieces2d,
    black_pieces3d = @black_pieces3d,
    black_pieces2d = @black_pieces2d,
    status = 'active',
    started_at = @now,
    turn_started_at = @now,
    deadline_at = @deadline_at,
    version = version + 1,
    updated_at = @now
WHERE id = @id
RETURNING *;

-- name: ListGameMoves :many
SELECT * FROM game_moves WHERE game_id = @game_id ORDER BY ply;

-- name: ListUserGames :many
SELECT * FROM games
WHERE (white_id = @user_id OR black_id = @user_id)
  AND (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status')::text)
ORDER BY created_at DESC, id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: CountUserGames :one
SELECT count(*) FROM games
WHERE (white_id = @user_id OR black_id = @user_id)
  AND (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status')::text);

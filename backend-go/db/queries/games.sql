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

-- name: InsertMatchedGame :one
INSERT INTO games (
    id, code, creator_id, white_id, black_id, initial_seconds, increment_seconds, category, rated,
    status, source, fen, ply, white_ms, black_ms, turn_started_at, deadline_at,
    white_pieces3d, white_pieces2d, black_pieces3d, black_pieces2d, board,
    version, created_at, updated_at, started_at
) VALUES (
    @id, NULL, @white_id, @white_id, @black_id, @initial_seconds, @increment_seconds, @category, @rated,
    'active', 'queue', @fen, 0, @white_ms, @black_ms, @now, @deadline_at,
    @white_pieces3d, @white_pieces2d, @black_pieces3d, @black_pieces2d, @board,
    1, @now, @now, @now
)
RETURNING *;

-- name: RecentColorBalance :one
SELECT COALESCE(sum(CASE WHEN white_id = @user_id THEN 1 ELSE -1 END), 0)::int AS balance
FROM (
    SELECT white_id FROM games
    WHERE (white_id = @user_id OR black_id = @user_id) AND started_at IS NOT NULL
    ORDER BY started_at DESC, id DESC
    LIMIT 10
) recent;

-- name: GetGameByID :one
SELECT * FROM games WHERE id = @id;

-- name: LockGameByCode :one
SELECT * FROM games WHERE code = @code FOR NO KEY UPDATE;

-- name: LockUserRow :one
SELECT * FROM users WHERE id = @id FOR NO KEY UPDATE;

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

-- name: LockGameByID :one
SELECT * FROM games WHERE id = @id FOR NO KEY UPDATE;

-- name: ListExpiredGameIDs :many
SELECT id FROM games
WHERE status IN ('waiting', 'active') AND deadline_at <= @now
  AND NOT (id = ANY(COALESCE(@exclude::uuid[], '{}')))
ORDER BY deadline_at, id
LIMIT @page_limit;

-- name: ListActiveGamesForPresence :many
SELECT id, white_id, black_id, ply FROM games
WHERE status = 'active' AND white_id IS NOT NULL AND black_id IS NOT NULL
ORDER BY id;

-- name: LockExpiredGame :one
SELECT * FROM games
WHERE id = @id AND status IN ('waiting', 'active') AND deadline_at <= @now
FOR NO KEY UPDATE SKIP LOCKED;

-- name: InsertGameMove :exec
INSERT INTO game_moves (game_id, ply, uci, san, clock_ms, created_at)
VALUES (@game_id, @ply, @uci, @san, @clock_ms, @now);

-- name: ApplyGameMove :one
UPDATE games SET
    fen = @fen,
    ply = @ply,
    white_ms = @white_ms,
    black_ms = @black_ms,
    turn_started_at = @now,
    deadline_at = sqlc.narg('deadline_at'),
    draw_offer = sqlc.narg('draw_offer'),
    version = version + 1,
    updated_at = @now
WHERE id = @id
RETURNING *;

-- name: SetGameDrawOffer :one
UPDATE games SET
    draw_offer = sqlc.narg('draw_offer'),
    version = version + 1,
    updated_at = @now
WHERE id = @id
RETURNING *;

-- name: LockWaitingRoomsByCreator :many
-- First step of cancelling a soft-deleted account's rooms. SKIP LOCKED: a room
-- someone else is already changing (join, abort, sweep) is left to them.
SELECT id FROM games
WHERE creator_id = @creator_id AND status = 'waiting'
ORDER BY id
FOR NO KEY UPDATE SKIP LOCKED;

-- name: AbortWaitingRooms :many
-- Second step: aborts exactly the rooms locked above.
UPDATE games SET
    status = 'aborted',
    termination = 'aborted',
    ended_at = @now,
    deadline_at = NULL,
    draw_offer = NULL,
    version = version + 1,
    updated_at = @now
WHERE id = ANY(@ids::uuid[]) AND status = 'waiting'
RETURNING id;

-- name: FinishGame :one
UPDATE games SET
    status = @status,
    result = sqlc.narg('result'),
    termination = @termination,
    white_ms = @white_ms,
    black_ms = @black_ms,
    ended_at = @now,
    deadline_at = NULL,
    draw_offer = NULL,
    version = version + 1,
    updated_at = @now
WHERE id = @id
RETURNING *;

-- name: InsertProgressionOutbox :exec
INSERT INTO progression_outbox (game_id, kind, created_at, next_attempt_at)
VALUES (@game_id, @kind, @now, @now)
ON CONFLICT (game_id, kind) DO NOTHING;

-- name: ListLiveGames :many
SELECT * FROM games
WHERE status = 'active' AND source = 'queue'
ORDER BY started_at DESC, id
LIMIT @page_limit OFFSET @page_offset;

-- name: CountLiveGames :one
SELECT count(*) FROM games WHERE status = 'active' AND source = 'queue';

-- name: AnnulGame :one
UPDATE games SET result = NULL, termination = 'annulled', version = version + 1, updated_at = @now
WHERE id = @id
RETURNING *;

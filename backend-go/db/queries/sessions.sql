-- name: CreateSession :one
INSERT INTO sessions (id, user_id, token_hash, user_agent, ip, expires_at, scope)
VALUES (@id, @user_id, @token_hash, @user_agent, @ip, @expires_at, @scope)
RETURNING *;

-- name: GetSessionByTokenHash :one
SELECT s.id, s.user_id, s.token_hash, s.user_agent, s.ip, s.created_at,
       s.last_seen_at, s.expires_at, s.revoked_at, s.scope,
       u.role, u.banned_until, u.ban_reason, u.deleted_at
FROM sessions s
JOIN users u ON u.id = s.user_id
WHERE s.token_hash = @token_hash;

-- name: TouchSession :exec
UPDATE sessions SET last_seen_at = @last_seen_at, expires_at = @expires_at
WHERE id = @id;

-- name: RevokeSession :execrows
UPDATE sessions SET revoked_at = @at
WHERE id = @id AND user_id = @user_id AND revoked_at IS NULL;

-- name: RevokeUserSessions :exec
UPDATE sessions SET revoked_at = @at
WHERE user_id = @user_id AND revoked_at IS NULL
  AND id IS DISTINCT FROM sqlc.narg('except_id')::uuid;

-- name: RevokeAllUserSessions :execrows
UPDATE sessions SET revoked_at = @at
WHERE user_id = @user_id AND revoked_at IS NULL AND expires_at > @now;

-- name: ListActiveSessions :many
SELECT * FROM sessions
WHERE user_id = @user_id AND revoked_at IS NULL AND expires_at > @now
ORDER BY last_seen_at DESC;

-- name: GetActiveSession :one
SELECT * FROM sessions
WHERE id = @id AND revoked_at IS NULL AND expires_at > @now;

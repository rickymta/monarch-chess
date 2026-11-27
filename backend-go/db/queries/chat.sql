-- name: InsertChatMessage :one
-- Inserts only while the sender has no active mute (no row = muted), so a mute
-- that lands between the service's check and this insert still wins.
INSERT INTO chat_messages (id, channel, user_id, body, created_at)
SELECT @id::uuid, @channel::text, @user_id::uuid, @body::text, @created_at::timestamptz
WHERE NOT EXISTS (
    SELECT 1 FROM chat_mutes m WHERE m.user_id = @user_id::uuid AND m.muted_until > @created_at::timestamptz
)
RETURNING *;

-- name: ListChatHistory :many
-- Newest first (the service reverses it); one query returns the senders too.
-- An unknown before_id yields an empty page.
SELECT m.id, m.channel, m.body, m.created_at, sqlc.embed(u)
FROM chat_messages m
JOIN users u ON u.id = m.user_id
WHERE m.channel = @channel
  AND m.deleted_at IS NULL
  AND (sqlc.narg('before_id')::uuid IS NULL
       OR (m.created_at, m.id) < (SELECT b.created_at, b.id FROM chat_messages b WHERE b.id = sqlc.narg('before_id')::uuid))
ORDER BY m.created_at DESC, m.id DESC
LIMIT @page_limit;

-- name: GetChatMessage :one
SELECT * FROM chat_messages WHERE id = @id;

-- name: LockChatMessage :one
SELECT * FROM chat_messages WHERE id = @id FOR UPDATE;

-- name: SoftDeleteChatMessage :one
UPDATE chat_messages SET deleted_at = @now, deleted_by = @deleted_by
WHERE id = @id AND deleted_at IS NULL
RETURNING *;

-- name: GetChatMute :one
-- An active mute only: rows in the past mean not muted.
SELECT * FROM chat_mutes WHERE user_id = @user_id AND muted_until > @now;

-- name: LockChatMute :one
SELECT * FROM chat_mutes WHERE user_id = @user_id FOR UPDATE;

-- name: UpsertChatMute :one
INSERT INTO chat_mutes (user_id, muted_until, reason, created_by, created_at)
VALUES (@user_id, @muted_until, @reason, @created_by, @created_at)
ON CONFLICT (user_id) DO UPDATE
SET muted_until = EXCLUDED.muted_until, reason = EXCLUDED.reason,
    created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at
RETURNING *;

-- name: DeleteChatMute :exec
DELETE FROM chat_mutes WHERE user_id = @user_id;

-- name: AdminListChatMessages :many
-- channel: exact channel when set; only_games: every game channel.
SELECT m.id, m.channel, m.body, m.created_at, m.deleted_at, m.deleted_by,
       sqlc.embed(u), mu.muted_until AS sender_muted_until
FROM chat_messages m
JOIN users u ON u.id = m.user_id
LEFT JOIN chat_mutes mu ON mu.user_id = m.user_id AND mu.muted_until > @now
WHERE (sqlc.narg('channel')::text IS NULL OR m.channel = sqlc.narg('channel')::text)
  AND (NOT @only_games::boolean OR m.channel LIKE 'game:%')
  AND (sqlc.narg('user_id')::uuid IS NULL OR m.user_id = sqlc.narg('user_id')::uuid)
  AND (@include_deleted::boolean OR m.deleted_at IS NULL)
ORDER BY m.created_at DESC, m.id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: AdminCountChatMessages :one
SELECT count(*) FROM chat_messages m
WHERE (sqlc.narg('channel')::text IS NULL OR m.channel = sqlc.narg('channel')::text)
  AND (NOT @only_games::boolean OR m.channel LIKE 'game:%')
  AND (sqlc.narg('user_id')::uuid IS NULL OR m.user_id = sqlc.narg('user_id')::uuid)
  AND (@include_deleted::boolean OR m.deleted_at IS NULL);

-- name: DeleteOldGlobalChatMessages :execrows
-- One janitor batch of expired lobby messages (uses the channel index).
DELETE FROM chat_messages
WHERE id IN (
    SELECT c.id FROM chat_messages c
    WHERE c.channel = 'global' AND c.created_at < @before
    ORDER BY c.created_at
    LIMIT @batch_size
);

-- name: DeleteOldGameChatMessages :execrows
-- One janitor batch of expired game messages.
DELETE FROM chat_messages
WHERE id IN (
    SELECT c.id FROM chat_messages c
    WHERE c.channel <> 'global' AND c.created_at < @before
    ORDER BY c.created_at
    LIMIT @batch_size
);

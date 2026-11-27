-- name: AdminListUsers :many
SELECT * FROM users
WHERE (sqlc.narg('id')::uuid IS NULL OR id = sqlc.narg('id')::uuid)
  AND (sqlc.narg('pattern')::text IS NULL
       OR email ILIKE sqlc.narg('pattern')::text
       OR display_name ILIKE sqlc.narg('pattern')::text)
  AND (sqlc.narg('role')::text IS NULL OR role = sqlc.narg('role')::text)
  AND (NOT @banned_only::boolean OR banned_until > @now::timestamptz)
  AND (NOT @deleted_only::boolean OR deleted_at IS NOT NULL)
ORDER BY created_at DESC, id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: AdminCountUsers :one
SELECT count(*) FROM users
WHERE (sqlc.narg('id')::uuid IS NULL OR id = sqlc.narg('id')::uuid)
  AND (sqlc.narg('pattern')::text IS NULL
       OR email ILIKE sqlc.narg('pattern')::text
       OR display_name ILIKE sqlc.narg('pattern')::text)
  AND (sqlc.narg('role')::text IS NULL OR role = sqlc.narg('role')::text)
  AND (NOT @banned_only::boolean OR banned_until > @now::timestamptz)
  AND (NOT @deleted_only::boolean OR deleted_at IS NOT NULL);

-- name: AdminListRatingsByUsers :many
SELECT * FROM ratings WHERE user_id = ANY(@ids::uuid[]);

-- name: AdminLastSeenByUsers :many
SELECT user_id, max(last_seen_at)::timestamptz AS last_seen_at
FROM sessions WHERE user_id = ANY(@ids::uuid[])
GROUP BY user_id;

-- name: AdminListUserSessions :many
SELECT * FROM sessions WHERE user_id = @user_id
ORDER BY created_at DESC, id DESC
LIMIT 20;

-- name: AdminListReportsAgainst :many
SELECT * FROM reports WHERE target_id = @user_id
ORDER BY created_at DESC, id DESC
LIMIT 20;

-- name: AdminListUserBans :many
SELECT * FROM bans WHERE user_id = @user_id
ORDER BY created_at DESC, id DESC;

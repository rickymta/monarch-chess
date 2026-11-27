-- name: InsertAuditLog :exec
INSERT INTO admin_audit_log (id, actor_id, action, target_type, target_id, before, after, reason, ip, created_at)
VALUES (@id, @actor_id, @action, @target_type, @target_id, @before, @after, @reason, @ip, @created_at);

-- name: AdminListAuditLog :many
SELECT * FROM admin_audit_log
WHERE (sqlc.narg('actor_id')::uuid IS NULL OR actor_id = sqlc.narg('actor_id')::uuid)
  AND (@action::text = '' OR action = @action::text)
  AND (@target_type::text = '' OR target_type = @target_type::text)
  AND (@target_id::text = '' OR target_id = @target_id::text)
  AND (sqlc.narg('from_at')::timestamptz IS NULL OR created_at >= sqlc.narg('from_at')::timestamptz)
  AND (sqlc.narg('to_at')::timestamptz IS NULL OR created_at <= sqlc.narg('to_at')::timestamptz)
ORDER BY created_at DESC, id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: AdminCountAuditLog :one
SELECT count(*) FROM admin_audit_log
WHERE (sqlc.narg('actor_id')::uuid IS NULL OR actor_id = sqlc.narg('actor_id')::uuid)
  AND (@action::text = '' OR action = @action::text)
  AND (@target_type::text = '' OR target_type = @target_type::text)
  AND (@target_id::text = '' OR target_id = @target_id::text)
  AND (sqlc.narg('from_at')::timestamptz IS NULL OR created_at >= sqlc.narg('from_at')::timestamptz)
  AND (sqlc.narg('to_at')::timestamptz IS NULL OR created_at <= sqlc.narg('to_at')::timestamptz);

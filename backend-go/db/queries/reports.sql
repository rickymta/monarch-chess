-- name: CreateReport :one
INSERT INTO reports (id, reporter_id, target_id, game_id, reason, details, status, created_at, chat_message_id, chat_body)
VALUES (@id, @reporter_id, @target_id, @game_id, @reason, @details, 'open', @created_at, @chat_message_id, @chat_body)
ON CONFLICT (reporter_id, target_id, COALESCE(game_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'open'
DO NOTHING
RETURNING id;

-- name: AdminListReports :many
-- The open queue is worked oldest first; every other view is newest first.
SELECT * FROM reports
WHERE (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status')::text)
  AND (sqlc.narg('target_id')::uuid IS NULL OR target_id = sqlc.narg('target_id')::uuid)
ORDER BY (CASE WHEN @oldest_first::boolean THEN created_at END) ASC NULLS LAST, created_at DESC, id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: AdminCountReports :one
SELECT count(*) FROM reports
WHERE (sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status')::text)
  AND (sqlc.narg('target_id')::uuid IS NULL OR target_id = sqlc.narg('target_id')::uuid);

-- name: AdminHandleReport :one
-- Only an open report can be handled, so concurrent moderators cannot both win.
UPDATE reports
SET status = @status, handled_at = @handled_at, handled_by = @handled_by, note = @note
WHERE id = @id AND status = 'open'
RETURNING *;

-- name: GetReportByID :one
SELECT * FROM reports WHERE id = @id;

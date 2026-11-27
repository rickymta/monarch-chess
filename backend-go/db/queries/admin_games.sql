-- name: AdminListGames :many
SELECT g.* FROM games g
WHERE (sqlc.narg('status')::text IS NULL OR g.status = sqlc.narg('status')::text)
  AND (sqlc.narg('user_id')::uuid IS NULL OR g.white_id = sqlc.narg('user_id')::uuid OR g.black_id = sqlc.narg('user_id')::uuid)
  AND (NOT @rated_only::boolean OR g.rated)
  AND (sqlc.narg('termination')::text IS NULL OR g.termination = sqlc.narg('termination')::text)
  AND ((sqlc.narg('code')::text IS NULL AND sqlc.narg('pattern')::text IS NULL)
       OR g.code = sqlc.narg('code')::text
       OR EXISTS (
        SELECT 1 FROM users u
        WHERE u.id IN (g.white_id, g.black_id) AND u.display_name ILIKE sqlc.narg('pattern')::text))
ORDER BY g.created_at DESC, g.id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: AdminCountGames :one
SELECT count(*) FROM games g
WHERE (sqlc.narg('status')::text IS NULL OR g.status = sqlc.narg('status')::text)
  AND (sqlc.narg('user_id')::uuid IS NULL OR g.white_id = sqlc.narg('user_id')::uuid OR g.black_id = sqlc.narg('user_id')::uuid)
  AND (NOT @rated_only::boolean OR g.rated)
  AND (sqlc.narg('termination')::text IS NULL OR g.termination = sqlc.narg('termination')::text)
  AND ((sqlc.narg('code')::text IS NULL AND sqlc.narg('pattern')::text IS NULL)
       OR g.code = sqlc.narg('code')::text
       OR EXISTS (
        SELECT 1 FROM users u
        WHERE u.id IN (g.white_id, g.black_id) AND u.display_name ILIKE sqlc.narg('pattern')::text));

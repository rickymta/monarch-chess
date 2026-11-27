-- name: CreateReport :one
INSERT INTO reports (id, reporter_id, target_id, game_id, reason, details, status, created_at)
VALUES (@id, @reporter_id, @target_id, @game_id, @reason, @details, 'open', @created_at)
ON CONFLICT (reporter_id, target_id, COALESCE(game_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'open'
DO NOTHING
RETURNING id;

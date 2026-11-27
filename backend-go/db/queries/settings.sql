-- name: ListSettings :many
SELECT key, value FROM settings;

-- name: ListRewardOnlyItemIDs :many
SELECT id FROM catalog_items WHERE reward_only;

-- name: UpsertSetting :exec
INSERT INTO settings (key, value, updated_at, updated_by)
VALUES (@key, @value, @now, @updated_by)
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;

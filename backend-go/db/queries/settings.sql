-- name: ListSettings :many
SELECT key, value FROM settings;

-- name: ListRewardOnlyItemIDs :many
SELECT id FROM catalog_items WHERE reward_only;

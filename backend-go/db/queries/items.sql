-- name: ListOwnedItemIDs :many
SELECT id FROM catalog_items WHERE is_default
UNION
SELECT item_id FROM item_grants WHERE user_id = @user_id AND revoked_at IS NULL;

-- name: OwnsItem :one
SELECT EXISTS (
    SELECT 1 FROM catalog_items c WHERE c.id = @item_id AND c.is_default
    UNION ALL
    SELECT 1 FROM item_grants g WHERE g.user_id = @user_id AND g.item_id = @item_id AND g.revoked_at IS NULL
) AS owned;

-- name: UpsertRewardGrant :exec
INSERT INTO item_grants (id, user_id, item_id, source, ref, price, granted_at)
VALUES (@id, @user_id, @item_id, 'reward', @ref, 0, @granted_at)
ON CONFLICT ON CONSTRAINT item_grants_source_key DO UPDATE SET revoked_at = NULL;

-- name: RevokeGrantsByRef :many
UPDATE item_grants SET revoked_at = @now
WHERE user_id = @user_id AND ref = @ref AND revoked_at IS NULL
RETURNING item_id;

-- name: ClearLoadoutItem :exec
UPDATE users SET
    loadout_pieces3d = CASE WHEN loadout_pieces3d = @item_id THEN NULL ELSE loadout_pieces3d END,
    loadout_pieces2d = CASE WHEN loadout_pieces2d = @item_id THEN NULL ELSE loadout_pieces2d END,
    loadout_board = CASE WHEN loadout_board = @item_id THEN NULL ELSE loadout_board END,
    loadout_chat_frame = CASE WHEN loadout_chat_frame = @item_id THEN NULL ELSE loadout_chat_frame END,
    loadout_nameplate = CASE WHEN loadout_nameplate = @item_id THEN NULL ELSE loadout_nameplate END
WHERE id = @user_id;

-- name: UpdateUserLoadout :exec
UPDATE users SET
    loadout_pieces3d = sqlc.narg('pieces3d'),
    loadout_pieces2d = sqlc.narg('pieces2d'),
    loadout_board = sqlc.narg('board'),
    loadout_chat_frame = sqlc.narg('chat_frame'),
    loadout_nameplate = sqlc.narg('nameplate'),
    updated_at = now()
WHERE id = @id;

-- name: AdminListCatalogItems :many
-- Kind order (3D pieces, 2D pieces, boards, chat frames, nameplates) must match ListEnabledCatalogItems in shop.sql.
SELECT * FROM catalog_items
ORDER BY CASE kind WHEN 'pieces3d' THEN 1 WHEN 'pieces2d' THEN 2 WHEN 'boards' THEN 3 WHEN 'chat_frame' THEN 4 ELSE 5 END, sort_order, id;

-- name: AdminLockCatalogItem :one
SELECT * FROM catalog_items WHERE id = @id FOR NO KEY UPDATE;

-- name: AdminUpdateCatalogItem :one
UPDATE catalog_items SET name = @name, price = @price, enabled = @enabled, sort_order = @sort_order
WHERE id = @id
RETURNING *;

-- name: AdminCatalogSales :many
-- Kind order must match ListEnabledCatalogItems in shop.sql.
SELECT c.id AS item_id, c.name,
       count(g.id)::bigint AS purchases,
       COALESCE(sum(g.price), 0)::bigint AS points_spent
FROM catalog_items c
LEFT JOIN item_grants g ON g.item_id = c.id AND g.source = 'purchase'
GROUP BY c.id, c.name, c.kind, c.sort_order
ORDER BY CASE c.kind WHEN 'pieces3d' THEN 1 WHEN 'pieces2d' THEN 2 WHEN 'boards' THEN 3 WHEN 'chat_frame' THEN 4 ELSE 5 END, c.sort_order, c.id;

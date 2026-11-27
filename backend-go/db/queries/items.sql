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
    loadout_board = CASE WHEN loadout_board = @item_id THEN NULL ELSE loadout_board END
WHERE id = @user_id;

-- name: UpdateUserLoadout :exec
UPDATE users SET
    loadout_pieces3d = sqlc.narg('pieces3d'),
    loadout_pieces2d = sqlc.narg('pieces2d'),
    loadout_board = sqlc.narg('board'),
    updated_at = now()
WHERE id = @id;

-- name: ListEnabledCatalogItems :many
SELECT * FROM catalog_items
WHERE enabled
ORDER BY CASE kind WHEN 'pieces3d' THEN 1 WHEN 'pieces2d' THEN 2 WHEN 'boards' THEN 3 WHEN 'chat_frame' THEN 4 ELSE 5 END, sort_order, id;

-- name: GetCatalogItem :one
SELECT * FROM catalog_items WHERE id = @id;

-- name: ListDefaultItems :many
SELECT * FROM catalog_items WHERE is_default;

-- name: InsertPurchaseGrant :exec
INSERT INTO item_grants (id, user_id, item_id, source, ref, price, granted_at)
VALUES (@id, @user_id, @item_id, 'purchase', 'purchase', @price, @granted_at);

-- name: ListPointTransactions :many
SELECT * FROM point_transactions
WHERE user_id = @user_id
ORDER BY created_at DESC, id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: CountPointTransactions :one
SELECT count(*) FROM point_transactions WHERE user_id = @user_id;

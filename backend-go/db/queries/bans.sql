-- name: InsertBan :exec
INSERT INTO bans (id, user_id, banned_by, reason, until, created_at)
VALUES (@id, @user_id, @banned_by, @reason, @until, @now);

-- name: LiftLatestBan :execrows
UPDATE bans SET lifted_at = @now, lifted_by = @lifted_by, lift_reason = @lift_reason
WHERE id = (
    SELECT b.id FROM bans b
    WHERE b.user_id = @user_id AND b.lifted_at IS NULL
    ORDER BY b.created_at DESC, b.id DESC
    LIMIT 1
);

-- name: SetUserBan :exec
UPDATE users SET banned_until = @banned_until, ban_reason = @ban_reason, updated_at = @now
WHERE id = @id;

-- name: ClearUserBan :exec
UPDATE users SET banned_until = NULL, ban_reason = NULL, updated_at = @now
WHERE id = @id;

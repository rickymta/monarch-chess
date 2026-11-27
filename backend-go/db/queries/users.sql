-- name: CreateUser :one
INSERT INTO users (id, email, password_hash, display_name, role, avatar)
VALUES (@id, @email, @password_hash, @display_name, @role, @avatar)
RETURNING *;

-- name: GetUserByID :one
SELECT * FROM users WHERE id = @id;

-- name: GetUserByEmail :one
SELECT * FROM users WHERE email = @email;

-- name: UpdateUserProfile :one
UPDATE users SET display_name = @display_name, avatar = @avatar, updated_at = now()
WHERE id = @id
RETURNING *;

-- name: SetUserPassword :exec
UPDATE users SET password_hash = @password_hash, updated_at = now() WHERE id = @id;

-- name: MarkEmailVerified :exec
UPDATE users SET email_verified_at = @at, updated_at = @at WHERE id = @id;

-- name: SetUserRole :exec
UPDATE users SET role = @role, updated_at = @now WHERE id = @id;

-- name: CountAdmins :one
SELECT count(*) FROM users WHERE role = 'admin' AND deleted_at IS NULL;

-- name: ListUsersByIDs :many
SELECT * FROM users WHERE id = ANY(@ids::uuid[]);

-- name: UserExists :one
-- Soft-deleted users do not exist for the public side (e.g. reporting them).
SELECT EXISTS (SELECT 1 FROM users WHERE id = @id AND deleted_at IS NULL);

-- name: SoftDeleteUser :exec
UPDATE users SET deleted_at = @now, updated_at = @now WHERE id = @id;

-- name: RestoreDeletedUser :exec
UPDATE users SET deleted_at = NULL, updated_at = @now WHERE id = @id;

-- name: SetUserAppearance :execrows
UPDATE users SET avatar_appearance = @avatar_appearance, updated_at = now()
WHERE id = @id AND deleted_at IS NULL;

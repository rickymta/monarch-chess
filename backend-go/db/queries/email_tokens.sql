-- name: CreateEmailToken :exec
INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
VALUES (@token_hash, @user_id, @purpose, @expires_at);

-- name: ConsumeEmailToken :one
UPDATE email_tokens SET used_at = @now
WHERE token_hash = @token_hash AND purpose = @purpose
  AND used_at IS NULL AND expires_at > @now
RETURNING user_id;

-- name: InvalidateEmailTokens :exec
UPDATE email_tokens SET used_at = @at
WHERE user_id = @user_id AND purpose = @purpose AND used_at IS NULL;

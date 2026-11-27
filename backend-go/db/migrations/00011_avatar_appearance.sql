-- +goose Up
-- Player-chosen 3D avatar look (body, outfit, colours) as a JSON object. NULL
-- means the player never chose one and clients fall back to their default.
-- The constraint is added NOT VALID and validated separately so the table scan
-- holds only SHARE UPDATE EXCLUSIVE, not ACCESS EXCLUSIVE.
ALTER TABLE users ADD COLUMN avatar_appearance jsonb;
ALTER TABLE users ADD CONSTRAINT users_avatar_appearance_object
    CHECK (jsonb_typeof(avatar_appearance) = 'object') NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_avatar_appearance_object;

-- +goose Down
ALTER TABLE users DROP COLUMN avatar_appearance;

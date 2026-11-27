-- +goose Up
-- Player-chosen 3D avatar look (body, outfit, colours) as a JSON object. NULL
-- means the player never chose one and clients fall back to their default.
ALTER TABLE users ADD COLUMN avatar_appearance jsonb
    CONSTRAINT users_avatar_appearance_object CHECK (jsonb_typeof(avatar_appearance) = 'object');

-- +goose Down
ALTER TABLE users DROP COLUMN avatar_appearance;

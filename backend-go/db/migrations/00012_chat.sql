-- +goose Up
-- Chat: lobby channel 'global' and per-game channels 'game:<uuid>'.
-- Numbered 00012 because another branch uses 00011; nothing here depends on it.
CREATE TABLE chat_messages (
    id uuid PRIMARY KEY,
    channel text NOT NULL
        CONSTRAINT chat_messages_channel_check
        CHECK (channel = 'global' OR channel ~ '^game:[0-9a-f-]{36}$'),
    user_id uuid NOT NULL REFERENCES users(id),
    -- Plain text, already normalised and filtered by the api.
    body text NOT NULL CONSTRAINT chat_messages_body_check CHECK (char_length(body) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL,
    -- Staff moderation (soft delete; the janitor removes old rows for good).
    deleted_at timestamptz,
    deleted_by uuid REFERENCES users(id)
);
CREATE INDEX chat_messages_channel_created_idx ON chat_messages(channel, created_at DESC, id DESC);
CREATE INDEX chat_messages_user_created_idx ON chat_messages(user_id, created_at DESC);
CREATE INDEX chat_messages_created_idx ON chat_messages(created_at);

-- A chat ban with an end time; a row in the past means not muted.
CREATE TABLE chat_mutes (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    muted_until timestamptz NOT NULL,
    reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
    created_by uuid REFERENCES users(id),
    created_at timestamptz NOT NULL
);

-- Two cosmetic kinds for chat: message frame and floating nameplate.
ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_kind_check;
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_kind_check
    CHECK (kind IN ('pieces3d','pieces2d','boards','chat_frame','nameplate'));

-- NULL means "the is_default item of that kind", or the client default.
ALTER TABLE users ADD COLUMN loadout_chat_frame text REFERENCES catalog_items(id);
ALTER TABLE users ADD COLUMN loadout_nameplate text REFERENCES catalog_items(id);

-- Reporting one chat message; chat_body keeps the text after the message is
-- moderated or cleaned up.
ALTER TABLE reports ADD COLUMN chat_message_id uuid REFERENCES chat_messages(id) ON DELETE SET NULL;
ALTER TABLE reports ADD COLUMN chat_body text CHECK (char_length(chat_body) <= 200);
-- The janitor deletes messages; ON DELETE SET NULL looks reports up by this column.
CREATE INDEX reports_chat_message_idx ON reports(chat_message_id) WHERE chat_message_id IS NOT NULL;

-- +goose Down
DROP INDEX reports_chat_message_idx;
ALTER TABLE reports DROP COLUMN chat_body;
ALTER TABLE reports DROP COLUMN chat_message_id;
ALTER TABLE users DROP COLUMN loadout_nameplate;
ALTER TABLE users DROP COLUMN loadout_chat_frame;
-- Items of the new kinds cannot survive the old CHECK.
DELETE FROM item_grants WHERE item_id IN (SELECT id FROM catalog_items WHERE kind IN ('chat_frame','nameplate'));
DELETE FROM asset_versions WHERE item_id IN (SELECT id FROM catalog_items WHERE kind IN ('chat_frame','nameplate'));
DELETE FROM catalog_items WHERE kind IN ('chat_frame','nameplate');
ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_kind_check;
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_kind_check
    CHECK (kind IN ('pieces3d','pieces2d','boards'));
DROP TABLE chat_mutes;
DROP TABLE chat_messages;

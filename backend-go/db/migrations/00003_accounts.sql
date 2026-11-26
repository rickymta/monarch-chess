-- +goose Up
CREATE TABLE users (
    id uuid PRIMARY KEY,
    email citext NOT NULL,
    password_hash text,
    display_name citext NOT NULL,
    role text NOT NULL DEFAULT 'player' CHECK (role IN ('player','moderator','admin')),
    avatar text NOT NULL DEFAULT 'pawn',
    points bigint NOT NULL DEFAULT 0,
    -- NULL loadout means "use the is_default catalog item of that kind".
    loadout_pieces3d text REFERENCES catalog_items(id),
    loadout_pieces2d text REFERENCES catalog_items(id),
    loadout_board text REFERENCES catalog_items(id),
    email_verified_at timestamptz,
    banned_until timestamptz,
    ban_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_email_key UNIQUE (email),
    CONSTRAINT users_display_name_key UNIQUE (display_name)
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash bytea NOT NULL UNIQUE,
    user_agent text NOT NULL DEFAULT '',
    ip inet,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);

CREATE TABLE email_tokens (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_purpose_idx ON email_tokens(user_id, purpose);

-- +goose Down
DROP TABLE email_tokens;
DROP TABLE sessions;
DROP TABLE users;

-- +goose Up
ALTER TABLE users ADD COLUMN xp bigint NOT NULL DEFAULT 0;
ALTER TABLE catalog_items ADD COLUMN reward_only boolean NOT NULL DEFAULT false;

DROP TABLE purchases;

CREATE TABLE item_grants (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id text NOT NULL REFERENCES catalog_items(id),
    source text NOT NULL CHECK (source IN ('purchase','reward')),
    ref text NOT NULL,
    price int NOT NULL DEFAULT 0 CHECK (price >= 0),
    granted_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CONSTRAINT item_grants_source_key UNIQUE (user_id, ref, item_id)
);
CREATE UNIQUE INDEX item_grants_purchase_key ON item_grants(user_id, item_id) WHERE source = 'purchase';
CREATE INDEX item_grants_active_idx ON item_grants(user_id) WHERE revoked_at IS NULL;

CREATE TABLE xp_awards (
    game_id uuid NOT NULL REFERENCES games(id),
    user_id uuid NOT NULL REFERENCES users(id),
    xp int NOT NULL CHECK (xp >= 0),
    created_at timestamptz NOT NULL,
    annulled_at timestamptz,
    PRIMARY KEY (game_id, user_id)
);
CREATE INDEX xp_awards_user_created_idx ON xp_awards(user_id, created_at);

CREATE TABLE seasons (
    id text PRIMARY KEY CHECK (id ~ '^[0-9]{4}-[0-9]{2}$'),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('active','closed')),
    closed_at timestamptz
);
CREATE UNIQUE INDEX seasons_one_active ON seasons ((true)) WHERE status = 'active';

CREATE TABLE season_ranks (
    season_id text NOT NULL REFERENCES seasons(id),
    user_id uuid NOT NULL REFERENCES users(id),
    category text NOT NULL CHECK (category IN ('bullet','blitz','rapid')),
    points int NOT NULL CHECK (points >= 0),
    peak_points int NOT NULL,
    start_points int NOT NULL,
    games int NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (season_id, user_id, category)
);
CREATE INDEX season_ranks_leaderboard_idx ON season_ranks(season_id, category, points DESC);

CREATE TABLE rank_changes (
    game_id uuid NOT NULL REFERENCES games(id),
    user_id uuid NOT NULL REFERENCES users(id),
    opponent_id uuid NOT NULL REFERENCES users(id),
    season_id text NOT NULL REFERENCES seasons(id),
    category text NOT NULL CHECK (category IN ('bullet','blitz','rapid')),
    points_before int NOT NULL,
    delta int NOT NULL,
    points_after int NOT NULL,
    created_at timestamptz NOT NULL,
    annulled_at timestamptz,
    PRIMARY KEY (game_id, user_id)
);
CREATE INDEX rank_changes_pair_idx ON rank_changes(user_id, opponent_id, category, created_at);
CREATE INDEX rank_changes_season_user_idx ON rank_changes(season_id, user_id, category);

CREATE TABLE progression_outbox (
    game_id uuid NOT NULL REFERENCES games(id),
    kind text NOT NULL CHECK (kind IN ('finish','annul')),
    created_at timestamptz NOT NULL,
    processed_at timestamptz,
    attempts int NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL,
    last_error text,
    PRIMARY KEY (game_id, kind)
);
CREATE INDEX progression_outbox_pending_idx ON progression_outbox(next_attempt_at) WHERE processed_at IS NULL;

-- +goose Down
DROP TABLE progression_outbox;
DROP TABLE rank_changes;
DROP TABLE season_ranks;
DROP TABLE seasons;
DROP TABLE xp_awards;
DROP TABLE item_grants;

CREATE TABLE purchases (
    user_id uuid NOT NULL REFERENCES users(id),
    item_id text NOT NULL REFERENCES catalog_items(id),
    price int NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, item_id)
);

ALTER TABLE catalog_items DROP COLUMN reward_only;
ALTER TABLE users DROP COLUMN xp;

-- +goose Up
CREATE TABLE settings (
    key text PRIMARY KEY,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL,
    updated_by uuid REFERENCES users(id)
);

CREATE TABLE games (
    id uuid PRIMARY KEY,
    code text,
    creator_id uuid NOT NULL REFERENCES users(id),
    white_id uuid REFERENCES users(id),
    black_id uuid REFERENCES users(id),
    initial_seconds int NOT NULL CHECK (initial_seconds >= 0),
    increment_seconds int NOT NULL CHECK (increment_seconds >= 0),
    -- NULL for unlimited games.
    category text CHECK (category IN ('bullet','blitz','rapid')),
    rated boolean NOT NULL,
    status text NOT NULL CHECK (status IN ('waiting','active','finished','aborted')),
    result text CHECK (result IN ('1-0','0-1','1/2-1/2')),
    termination text CHECK (termination IN (
        'checkmate','resign','timeout','abandon','stalemate','repetition',
        'fifty_moves','insufficient','agreement','aborted','annulled')),
    fen text NOT NULL,
    ply int NOT NULL DEFAULT 0,
    white_ms bigint NOT NULL,
    black_ms bigint NOT NULL,
    turn_started_at timestamptz,
    deadline_at timestamptz,
    draw_offer text CHECK (draw_offer IN ('white','black')),
    white_pieces3d text REFERENCES catalog_items(id),
    white_pieces2d text REFERENCES catalog_items(id),
    black_pieces3d text REFERENCES catalog_items(id),
    black_pieces2d text REFERENCES catalog_items(id),
    board text REFERENCES catalog_items(id),
    version bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    started_at timestamptz,
    ended_at timestamptz,
    CONSTRAINT games_code_key UNIQUE (code),
    CONSTRAINT games_rated_needs_category CHECK (NOT rated OR category IS NOT NULL)
);

CREATE INDEX games_deadline_idx ON games(deadline_at) WHERE status IN ('waiting','active');
CREATE INDEX games_white_idx ON games(white_id, created_at DESC);
CREATE INDEX games_black_idx ON games(black_id, created_at DESC);

CREATE TABLE game_moves (
    game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply int NOT NULL,
    uci text NOT NULL,
    san text NOT NULL,
    clock_ms bigint NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (game_id, ply)
);

CREATE TABLE ratings (
    user_id uuid NOT NULL REFERENCES users(id),
    category text NOT NULL CHECK (category IN ('bullet','blitz','rapid')),
    rating int NOT NULL,
    games int NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, category)
);

CREATE INDEX ratings_category_rating_idx ON ratings(category, rating DESC);

CREATE TABLE rating_changes (
    game_id uuid NOT NULL REFERENCES games(id),
    user_id uuid NOT NULL REFERENCES users(id),
    category text NOT NULL CHECK (category IN ('bullet','blitz','rapid')),
    rating_before int NOT NULL,
    rating_after int NOT NULL,
    delta int NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (game_id, user_id)
);

CREATE TABLE point_transactions (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id),
    delta bigint NOT NULL CHECK (delta <> 0),
    reason text NOT NULL CHECK (reason IN ('game_win','purchase','admin_adjust','annul')),
    ref text NOT NULL DEFAULT '',
    created_by uuid REFERENCES users(id),
    created_at timestamptz NOT NULL
);

CREATE INDEX point_transactions_user_idx ON point_transactions(user_id, created_at DESC);

-- +goose StatementBegin
CREATE FUNCTION point_transactions_reject_change() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'point_transactions is append-only';
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER point_transactions_append_only
    BEFORE UPDATE OR DELETE ON point_transactions
    FOR EACH ROW EXECUTE FUNCTION point_transactions_reject_change();

CREATE TABLE purchases (
    user_id uuid NOT NULL REFERENCES users(id),
    item_id text NOT NULL REFERENCES catalog_items(id),
    price int NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, item_id)
);

ALTER TABLE users ADD COLUMN current_game_id uuid REFERENCES games(id);

-- +goose Down
ALTER TABLE users DROP COLUMN current_game_id;
DROP TABLE purchases;
DROP TRIGGER point_transactions_append_only ON point_transactions;
DROP FUNCTION point_transactions_reject_change();
DROP TABLE point_transactions;
DROP TABLE rating_changes;
DROP TABLE ratings;
DROP TABLE game_moves;
DROP TABLE games;
DROP TABLE settings;

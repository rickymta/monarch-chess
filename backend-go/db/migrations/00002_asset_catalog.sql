-- +goose Up
CREATE TABLE catalog_items (
    id text PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('pieces3d','pieces2d','boards')),
    name text NOT NULL,
    price integer NOT NULL CHECK (price >= 0),
    sort_order integer NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    is_default boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX catalog_default_by_kind ON catalog_items(kind) WHERE is_default;

CREATE TABLE asset_versions (
    item_id text NOT NULL REFERENCES catalog_items(id),
    version integer NOT NULL CHECK (version > 0),
    format text NOT NULL CHECK (format IN ('glb','webp','png','json')),
    manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
    PRIMARY KEY (item_id, version)
);

-- +goose Down
DROP TABLE asset_versions;
DROP TABLE catalog_items;

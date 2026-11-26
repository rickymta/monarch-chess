package testenv_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/stdlib"

	"monarch/backend/db/assetseed"
	"monarch/backend/internal/testenv"
)

var catalogKinds = []string{"pieces3d", "pieces2d", "boards"}

var pieceKeys = []string{"wp", "wn", "wb", "wr", "wq", "wk", "bp", "bn", "bb", "br", "bq", "bk"}

// repoRoot resolves the repository root from this file's location
// (backend-go/internal/testenv/ -> ../../..).
func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", ".."))
}

// assetKey identifies one versioned asset as "kind/id/vN".
func assetKey(kind, id string, v int) string { return fmt.Sprintf("%s/%s/v%d", kind, id, v) }

var versionDir = regexp.MustCompile(`^v([0-9]+)$`)

// diskAssets lists every assets/{kind}/{id}/v{n} directory.
func diskAssets(t *testing.T, root string) map[string]bool {
	t.Helper()
	out := map[string]bool{}
	for _, kind := range catalogKinds {
		ids, err := os.ReadDir(filepath.Join(root, "assets", kind))
		if err != nil {
			t.Fatalf("read assets/%s: %v", kind, err)
		}
		for _, id := range ids {
			if !id.IsDir() {
				continue
			}
			vers, err := os.ReadDir(filepath.Join(root, "assets", kind, id.Name()))
			if err != nil {
				t.Fatalf("read assets/%s/%s: %v", kind, id.Name(), err)
			}
			for _, v := range vers {
				m := versionDir.FindStringSubmatch(v.Name())
				if !v.IsDir() || m == nil {
					continue
				}
				n, _ := strconv.Atoi(m[1])
				out[assetKey(kind, id.Name(), n)] = true
			}
		}
	}
	return out
}

type versionRow struct {
	Kind     string
	ID       string
	Version  int
	Manifest map[string]json.RawMessage
}

func loadVersions(t *testing.T, env *testenv.Env) []versionRow {
	t.Helper()
	rows, err := env.Pool.Query(context.Background(), `
		SELECT c.kind, v.item_id, v.version, v.manifest
		FROM asset_versions v JOIN catalog_items c ON c.id = v.item_id
		ORDER BY c.kind, v.item_id, v.version`)
	if err != nil {
		t.Fatalf("query asset_versions: %v", err)
	}
	defer rows.Close()
	var out []versionRow
	for rows.Next() {
		var r versionRow
		if err := rows.Scan(&r.Kind, &r.ID, &r.Version, &r.Manifest); err != nil {
			t.Fatalf("scan: %v", err)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestCatalogMatchesAssetsOnDisk(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	disk := diskAssets(t, repoRoot(t))
	db := map[string]bool{}
	for _, r := range loadVersions(t, env) {
		db[assetKey(r.Kind, r.ID, r.Version)] = true
	}
	if len(disk) == 0 {
		t.Fatal("no assets found on disk")
	}
	for k := range disk {
		if !db[k] {
			t.Errorf("on disk but missing from seeded catalog: %s", k)
		}
	}
	for k := range db {
		if !disk[k] {
			t.Errorf("in seeded catalog but missing on disk: %s", k)
		}
	}
}

func TestCatalogManifestPathsExist(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	root := repoRoot(t)
	sortedKeys := func(m map[string]string) []string {
		ks := make([]string, 0, len(m))
		for k := range m {
			ks = append(ks, k)
		}
		sort.Strings(ks)
		return ks
	}
	want := append([]string(nil), pieceKeys...)
	sort.Strings(want)

	checkPath := func(name, kind, id string, v int, p string) {
		prefix := fmt.Sprintf("assets/%s/%s/v%d/", kind, id, v)
		if strings.Contains(p, "..") {
			t.Errorf("%s: path %q contains '..'", name, p)
			return
		}
		if !strings.HasPrefix(p, prefix) {
			t.Errorf("%s: path %q does not start with %q", name, p, prefix)
			return
		}
		if st, err := os.Stat(filepath.Join(root, filepath.FromSlash(p))); err != nil || st.IsDir() {
			t.Errorf("%s: file %q does not exist", name, p)
		}
	}

	rows := loadVersions(t, env)
	if len(rows) == 0 {
		t.Fatal("no asset_versions seeded")
	}
	for _, r := range rows {
		name := assetKey(r.Kind, r.ID, r.Version)
		switch r.Kind {
		case "pieces3d", "boards":
			var p string
			if err := json.Unmarshal(r.Manifest["path"], &p); err != nil || p == "" {
				t.Errorf("%s: manifest.path missing or not a string", name)
				continue
			}
			checkPath(name, r.Kind, r.ID, r.Version, p)
			if r.Kind == "pieces3d" {
				var nodes map[string]string
				if err := json.Unmarshal(r.Manifest["nodes"], &nodes); err != nil {
					t.Errorf("%s: manifest.nodes invalid: %v", name, err)
					continue
				}
				if got := sortedKeys(nodes); strings.Join(got, ",") != strings.Join(want, ",") {
					t.Errorf("%s: manifest.nodes keys = %v, want %v", name, got, want)
				}
			}
		case "pieces2d":
			var images map[string]string
			if err := json.Unmarshal(r.Manifest["images"], &images); err != nil {
				t.Errorf("%s: manifest.images invalid: %v", name, err)
				continue
			}
			if got := sortedKeys(images); strings.Join(got, ",") != strings.Join(want, ",") {
				t.Errorf("%s: manifest.images keys = %v, want %v", name, got, want)
			}
			for k, p := range images {
				checkPath(name+"/"+k, r.Kind, r.ID, r.Version, p)
			}
		default:
			t.Errorf("%s: unexpected kind %q", name, r.Kind)
		}
	}
}

func TestCatalogDefaults(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	rows, err := env.Pool.Query(context.Background(),
		`SELECT id, kind, price, sort_order, enabled, is_default FROM catalog_items ORDER BY kind, sort_order`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	defaults := map[string][]string{}
	orders := map[string]map[int]string{}
	for rows.Next() {
		var id, kind string
		var price, order int
		var enabled, isDefault bool
		if err := rows.Scan(&id, &kind, &price, &order, &enabled, &isDefault); err != nil {
			t.Fatal(err)
		}
		if orders[kind] == nil {
			orders[kind] = map[int]string{}
		}
		if other, dup := orders[kind][order]; dup {
			t.Errorf("%s: sort_order %d shared by %q and %q", kind, order, other, id)
		}
		orders[kind][order] = id
		if isDefault {
			defaults[kind] = append(defaults[kind], id)
			if price != 0 || !enabled {
				t.Errorf("%s/%s: default must have price 0 and enabled, got price=%d enabled=%v", kind, id, price, enabled)
			}
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	for _, kind := range catalogKinds {
		if len(defaults[kind]) != 1 {
			t.Errorf("%s: want exactly one default, got %v", kind, defaults[kind])
		}
	}
}

func TestAssetSeedIdempotentAndKeepsEdits(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()

	counts := func() (items, versions int) {
		if err := env.Pool.QueryRow(ctx, `SELECT count(*) FROM catalog_items`).Scan(&items); err != nil {
			t.Fatal(err)
		}
		if err := env.Pool.QueryRow(ctx, `SELECT count(*) FROM asset_versions`).Scan(&versions); err != nil {
			t.Fatal(err)
		}
		return
	}
	items0, versions0 := counts()

	var id string
	var price0 int
	if err := env.Pool.QueryRow(ctx,
		`SELECT id, price FROM catalog_items WHERE NOT is_default ORDER BY id LIMIT 1`).Scan(&id, &price0); err != nil {
		t.Fatal(err)
	}
	if _, err := env.Pool.Exec(ctx,
		`UPDATE catalog_items SET price = price + 7, name = 'Đã sửa' WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}

	db := stdlib.OpenDBFromPool(env.Pool)
	defer db.Close()
	if err := assetseed.Apply(ctx, db); err != nil {
		t.Fatalf("re-apply: %v", err)
	}

	items1, versions1 := counts()
	if items1 != items0 || versions1 != versions0 {
		t.Errorf("counts changed: items %d->%d, versions %d->%d", items0, items1, versions0, versions1)
	}
	var name string
	var price int
	if err := env.Pool.QueryRow(ctx, `SELECT name, price FROM catalog_items WHERE id = $1`, id).Scan(&name, &price); err != nil {
		t.Fatal(err)
	}
	if name != "Đã sửa" || price != price0+7 {
		t.Errorf("edit overwritten: name=%q price=%d, want %q %d", name, price, "Đã sửa", price0+7)
	}
}

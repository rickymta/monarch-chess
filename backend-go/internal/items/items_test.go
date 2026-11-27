package items_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/items"
	"monarch/backend/internal/store"
	"monarch/backend/internal/testenv"
)

func TestKindMapping(t *testing.T) {
	cases := map[string]monarchv1.CatalogKind{
		"pieces3d": monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D,
		"pieces2d": monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D,
		"boards":   monarchv1.CatalogKind_CATALOG_KIND_BOARD,
	}
	for db, pb := range cases {
		if got := items.KindToProto(db); got != pb {
			t.Errorf("KindToProto(%q) = %v, want %v", db, got, pb)
		}
		got, ok := items.KindFromProto(pb)
		if !ok || got != db {
			t.Errorf("KindFromProto(%v) = %q,%v, want %q", pb, got, ok, db)
		}
	}
	if items.KindToProto("nope") != monarchv1.CatalogKind_CATALOG_KIND_UNSPECIFIED {
		t.Error("unknown kind must map to UNSPECIFIED")
	}
	if _, ok := items.KindFromProto(monarchv1.CatalogKind_CATALOG_KIND_UNSPECIFIED); ok {
		t.Error("UNSPECIFIED must not map")
	}
}

func pg(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func TestItemsGrantRevoke(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	env := testenv.New(t)
	ctx := context.Background()
	q := env.Queries
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

	uid, _ := uuid.NewV7()
	if _, err := q.CreateUser(ctx, store.CreateUserParams{
		ID: pg(uid), Email: "i@example.com", DisplayName: "Itemy", Role: "player", Avatar: "pawn",
	}); err != nil {
		t.Fatal(err)
	}
	all, err := q.ListEnabledCatalogItems(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var item store.CatalogItem
	for _, it := range all {
		if it.Kind == "pieces3d" && !it.IsDefault {
			item = it
			break
		}
	}
	if item.ID == "" {
		t.Fatal("no non-default pieces3d item")
	}

	owns := func() bool {
		ok, err := items.OwnsItem(ctx, q, uid, item.ID)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if owns() {
		t.Fatal("owns before any grant")
	}
	newly, err := items.Grant(ctx, q, uid, item.ID, "level:2", now)
	if err != nil || !newly {
		t.Fatalf("first grant = %v, %v; want true", newly, err)
	}
	newly, err = items.Grant(ctx, q, uid, item.ID, "season:x", now)
	if err != nil || newly {
		t.Fatalf("second source = %v, %v; want false", newly, err)
	}
	// put it in the loadout
	if err := q.UpdateUserLoadout(ctx, store.UpdateUserLoadoutParams{Pieces3d: pgtype.Text{String: item.ID, Valid: true}, ID: pg(uid)}); err != nil {
		t.Fatal(err)
	}
	lost, err := items.Revoke(ctx, q, uid, "level:2", now)
	if err != nil || len(lost) != 0 || !owns() {
		t.Fatalf("revoke level:2 lost=%v err=%v owned=%v", lost, err, owns())
	}
	lost, err = items.Revoke(ctx, q, uid, "season:x", now)
	if err != nil || len(lost) != 1 || lost[0] != item.ID || owns() {
		t.Fatalf("revoke season:x lost=%v err=%v owned=%v", lost, err, owns())
	}
	u, _ := q.GetUserByID(ctx, pg(uid))
	if u.LoadoutPieces3d.Valid {
		t.Fatalf("loadout = %q, want NULL", u.LoadoutPieces3d.String)
	}
	owned, err := items.Owned(ctx, q, uid)
	if err != nil || owned[item.ID] {
		t.Fatalf("Owned = %v, %v", owned, err)
	}
	newly, err = items.Grant(ctx, q, uid, item.ID, "level:2", now)
	if err != nil || !newly || !owns() {
		t.Fatalf("regrant = %v, %v, owned=%v", newly, err, owns())
	}
	// revoking an unknown ref is a no-op
	if lost, err := items.Revoke(ctx, q, uid, "nothing", now); err != nil || len(lost) != 0 {
		t.Fatalf("revoke unknown = %v, %v", lost, err)
	}
}

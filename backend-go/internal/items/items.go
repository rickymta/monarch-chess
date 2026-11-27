// Package items decides who owns which catalog item. Ownership is derived
// from item_grants sources (purchase or reward) plus the default item of each
// kind; revoking the last source of an equipped item resets that loadout slot.
package items

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/store"
)

// Catalog kinds as stored in catalog_items.kind.
const (
	KindPieces3D = "pieces3d"
	KindPieces2D = "pieces2d"
	KindBoard    = "boards"
	// KindChatFrame and KindNameplate are the chat cosmetics.
	KindChatFrame = "chat_frame"
	KindNameplate = "nameplate"
)

// KindToProto maps a DB kind to the proto enum (UNSPECIFIED when unknown).
func KindToProto(kind string) monarchv1.CatalogKind {
	switch kind {
	case KindPieces3D:
		return monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D
	case KindPieces2D:
		return monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D
	case KindBoard:
		return monarchv1.CatalogKind_CATALOG_KIND_BOARD
	case KindChatFrame:
		return monarchv1.CatalogKind_CATALOG_KIND_CHAT_FRAME
	case KindNameplate:
		return monarchv1.CatalogKind_CATALOG_KIND_NAMEPLATE
	}
	return monarchv1.CatalogKind_CATALOG_KIND_UNSPECIFIED
}

// KindFromProto maps the proto enum to a DB kind.
func KindFromProto(k monarchv1.CatalogKind) (string, bool) {
	switch k {
	case monarchv1.CatalogKind_CATALOG_KIND_PIECES_3D:
		return KindPieces3D, true
	case monarchv1.CatalogKind_CATALOG_KIND_PIECES_2D:
		return KindPieces2D, true
	case monarchv1.CatalogKind_CATALOG_KIND_BOARD:
		return KindBoard, true
	case monarchv1.CatalogKind_CATALOG_KIND_CHAT_FRAME:
		return KindChatFrame, true
	case monarchv1.CatalogKind_CATALOG_KIND_NAMEPLATE:
		return KindNameplate, true
	}
	return "", false
}

func pg(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

// Owned returns the ids the user owns: every default item plus items with a
// live grant. q must be bound to the caller's transaction when one exists.
func Owned(ctx context.Context, q *store.Queries, userID uuid.UUID) (map[string]bool, error) {
	ids, err := q.ListOwnedItemIDs(ctx, pg(userID))
	if err != nil {
		return nil, fmt.Errorf("list owned items: %w", err)
	}
	m := make(map[string]bool, len(ids))
	for _, id := range ids {
		m[id] = true
	}
	return m, nil
}

// OwnsItem reports whether the user owns one item.
func OwnsItem(ctx context.Context, q *store.Queries, userID uuid.UUID, itemID string) (bool, error) {
	ok, err := q.OwnsItem(ctx, store.OwnsItemParams{UserID: pg(userID), ItemID: itemID})
	if err != nil {
		return false, fmt.Errorf("owns item: %w", err)
	}
	return ok, nil
}

// Grant adds a reward source (ref) for an item, reviving it if that source was
// revoked earlier. newlyOwned is true when the user did not own the item before.
func Grant(ctx context.Context, q *store.Queries, userID uuid.UUID, itemID, ref string, now time.Time) (newlyOwned bool, err error) {
	had, err := OwnsItem(ctx, q, userID, itemID)
	if err != nil {
		return false, err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return false, fmt.Errorf("new id: %w", err)
	}
	if err := q.UpsertRewardGrant(ctx, store.UpsertRewardGrantParams{
		ID: pg(id), UserID: pg(userID), ItemID: itemID, Ref: ref,
		GrantedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
	}); err != nil {
		return false, fmt.Errorf("grant item: %w", err)
	}
	return !had, nil
}

// Revoke ends every live source with that ref. Items left with no source and
// sitting in the loadout fall back to the default (NULL). It returns the items
// the user no longer owns.
func Revoke(ctx context.Context, q *store.Queries, userID uuid.UUID, ref string, now time.Time) ([]string, error) {
	revoked, err := q.RevokeGrantsByRef(ctx, store.RevokeGrantsByRefParams{
		UserID: pg(userID), Ref: ref, Now: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
	})
	if err != nil {
		return nil, fmt.Errorf("revoke grants: %w", err)
	}
	var lost []string
	for _, itemID := range revoked {
		still, err := OwnsItem(ctx, q, userID, itemID)
		if err != nil {
			return nil, err
		}
		if still {
			continue
		}
		if err := q.ClearLoadoutItem(ctx, store.ClearLoadoutItemParams{ItemID: pgtype.Text{String: itemID, Valid: true}, UserID: pg(userID)}); err != nil {
			return nil, fmt.Errorf("clear loadout: %w", err)
		}
		lost = append(lost, itemID)
	}
	return lost, nil
}

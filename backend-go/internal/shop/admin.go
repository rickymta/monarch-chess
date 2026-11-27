package shop

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/store"
)

// AdminCatalogService implements monarchv1connect.AdminCatalogServiceHandler.
// Authorisation is enforced by the admin interceptor before a handler runs.
type AdminCatalogService struct {
	monarchv1connect.UnimplementedAdminCatalogServiceHandler // forward compatibility
	s                                                        *Service
}

var _ monarchv1connect.AdminCatalogServiceHandler = (*AdminCatalogService)(nil)

// NewAdminCatalogService returns an AdminCatalogService; nil Now and Log get defaults.
func NewAdminCatalogService(d Deps) *AdminCatalogService {
	return &AdminCatalogService{s: NewService(d)}
}

// ListItems lists every item, including disabled and reward-only ones.
func (a *AdminCatalogService) ListItems(ctx context.Context, _ *connect.Request[monarchv1.ListItemsRequest]) (*connect.Response[monarchv1.ListItemsResponse], error) {
	rows, err := a.s.d.Queries.AdminListCatalogItems(ctx)
	if err != nil {
		return nil, a.s.internal(err)
	}
	out := make([]*monarchv1.CatalogItem, 0, len(rows))
	for _, r := range rows {
		out = append(out, toProto(r, false))
	}
	return connect.NewResponse(&monarchv1.ListItemsResponse{Items: out}), nil
}

type itemState struct {
	Name      string `json:"name"`
	Price     int32  `json:"price"`
	Enabled   bool   `json:"enabled"`
	SortOrder int32  `json:"sort_order"`
}

func stateOf(it store.CatalogItem) itemState {
	return itemState{Name: it.Name, Price: it.Price, Enabled: it.Enabled, SortOrder: it.SortOrder}
}

// UpdateItem edits name, price, enabled and sort order under the item's row
// lock and audits the change in the same transaction.
func (a *AdminCatalogService) UpdateItem(ctx context.Context, req *connect.Request[monarchv1.UpdateItemRequest]) (*connect.Response[monarchv1.UpdateItemResponse], error) {
	m := req.Msg
	d := a.s.d
	name := strings.TrimSpace(m.Name)
	if name == "" {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	tx, err := d.Pool.Begin(ctx)
	if err != nil {
		return nil, a.s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	before, err := q.AdminLockCatalogItem(ctx, m.ItemId)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgItemNotFound)
	}
	if err != nil {
		return nil, a.s.internal(err)
	}
	if before.IsDefault && !m.Enabled {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgDefaultItemRequired)
	}
	want := itemState{Name: name, Price: int32(m.Price), Enabled: m.Enabled, SortOrder: m.SortOrder}
	if want == stateOf(before) {
		// Nothing changes: succeed without writing or auditing.
		return connect.NewResponse(&monarchv1.UpdateItemResponse{Item: toProto(before, false)}), nil
	}
	after, err := q.AdminUpdateCatalogItem(ctx, store.AdminUpdateCatalogItemParams{
		ID: m.ItemId, Name: name, Price: want.Price, Enabled: want.Enabled, SortOrder: want.SortOrder,
	})
	if err != nil {
		return nil, a.s.internal(err)
	}
	if err := audit.Record(ctx, q, d.Now().UTC(), audit.Entry{
		Action: audit.ActionCatalogUpdate, TargetType: audit.TargetCatalogItem, TargetID: m.ItemId,
		Before: stateOf(before), After: stateOf(after), Reason: m.Reason,
	}); err != nil {
		return nil, a.s.internal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, a.s.internal(err)
	}
	return connect.NewResponse(&monarchv1.UpdateItemResponse{Item: toProto(after, false)}), nil
}

// GetSalesStats counts purchases and points spent per item, revoked grants
// included.
func (a *AdminCatalogService) GetSalesStats(ctx context.Context, _ *connect.Request[monarchv1.GetSalesStatsRequest]) (*connect.Response[monarchv1.GetSalesStatsResponse], error) {
	rows, err := a.s.d.Queries.AdminCatalogSales(ctx)
	if err != nil {
		return nil, a.s.internal(err)
	}
	out := make([]*monarchv1.ItemSales, 0, len(rows))
	for _, r := range rows {
		out = append(out, &monarchv1.ItemSales{
			ItemId: r.ItemID, Name: r.Name, Purchases: uint32(r.Purchases), PointsSpent: r.PointsSpent,
		})
	}
	return connect.NewResponse(&monarchv1.GetSalesStatsResponse{Items: out}), nil
}

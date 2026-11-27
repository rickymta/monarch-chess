// Package shop serves the catalog, purchases and the point history.
package shop

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/items"
	"monarch/backend/internal/points"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

// Deps are the Service dependencies.
type Deps struct {
	Pool    *pgxpool.Pool
	Queries *store.Queries
	Bus     *realtime.Bus
	Now     func() time.Time
	Log     *slog.Logger
}

// Service implements monarchv1connect.ShopServiceHandler.
type Service struct{ d Deps }

var _ monarchv1connect.ShopServiceHandler = (*Service)(nil)

// NewService returns a Service; nil Now and Log get defaults.
func NewService(d Deps) *Service {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{d: d}
}

func (s *Service) internal(err error) error {
	s.d.Log.Error("shop service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func pg(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func toProto(it store.CatalogItem, owned bool) *monarchv1.CatalogItem {
	return &monarchv1.CatalogItem{
		Id: it.ID, Kind: items.KindToProto(it.Kind), Name: it.Name, Price: int64(it.Price),
		Enabled: it.Enabled, SortOrder: it.SortOrder, Owned: owned,
		IsDefault: it.IsDefault, RewardOnly: it.RewardOnly,
	}
}

// ListCatalog lists enabled items; guests see owned = false everywhere.
func (s *Service) ListCatalog(ctx context.Context, _ *connect.Request[monarchv1.ListCatalogRequest]) (*connect.Response[monarchv1.ListCatalogResponse], error) {
	rows, err := s.d.Queries.ListEnabledCatalogItems(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	var owned map[string]bool
	if p, ok := principal.From(ctx); ok {
		if owned, err = items.Owned(ctx, s.d.Queries, p.UserID); err != nil {
			return nil, s.internal(err)
		}
	}
	out := make([]*monarchv1.CatalogItem, 0, len(rows))
	for _, r := range rows {
		out = append(out, toProto(r, owned[r.ID]))
	}
	return connect.NewResponse(&monarchv1.ListCatalogResponse{Items: out}), nil
}

// Buy spends points on an item, atomically under the user's row lock.
func (s *Service) Buy(ctx context.Context, req *connect.Request[monarchv1.BuyRequest]) (*connect.Response[monarchv1.BuyResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	now := s.d.Now()
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	balance, err := q.LockUser(ctx, pg(p.UserID))
	if err != nil {
		return nil, s.internal(err)
	}
	item, err := q.GetCatalogItem(ctx, req.Msg.ItemId)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !item.Enabled) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgItemNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if item.RewardOnly {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgRewardOnly)
	}
	owned := item.IsDefault
	if !owned {
		if owned, err = items.OwnsItem(ctx, q, p.UserID, item.ID); err != nil {
			return nil, s.internal(err)
		}
	}
	if owned {
		return nil, apperr.New(connect.CodeAlreadyExists, apperr.MsgItemOwned)
	}
	if balance < int64(item.Price) {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgNotEnoughPoints)
	}
	gid, err := uuid.NewV7()
	if err != nil {
		return nil, s.internal(err)
	}
	if err := q.InsertPurchaseGrant(ctx, store.InsertPurchaseGrantParams{
		ID: pg(gid), UserID: pg(p.UserID), ItemID: item.ID, Price: item.Price,
		GrantedAt: pgtype.Timestamptz{Time: now.UTC(), Valid: true},
	}); err != nil {
		return nil, s.internal(err)
	}
	// The ledger rejects zero deltas, so free items only get a grant row.
	if item.Price > 0 {
		balance, err = points.Apply(ctx, q, points.Entry{
			UserID: p.UserID, Delta: -int64(item.Price), Reason: points.ReasonPurchase, Ref: item.ID, Now: now,
		})
		if err != nil {
			return nil, s.internal(err)
		}
	}
	// Commit on a detached context so a client cancelling mid-commit cannot
	// leave a persisted purchase unpublished.
	if err := commitDetached(ctx, tx); err != nil {
		return nil, s.internal(err)
	}
	if item.Price == 0 {
		return connect.NewResponse(&monarchv1.BuyResponse{Item: toProto(item, true), Balance: balance}), nil
	}
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_PointsChanged{PointsChanged: &monarchv1.PointsChanged{
		Delta: -int64(item.Price), Balance: balance, Reason: points.ReasonPurchase,
	}}}
	if err := s.d.Bus.Publish(context.WithoutCancel(ctx), realtime.UserTopic(p.UserID), ev); err != nil {
		s.d.Log.Warn("publish points changed", "err", err, "user", p.UserID)
	}
	return connect.NewResponse(&monarchv1.BuyResponse{Item: toProto(item, true), Balance: balance}), nil
}

func commitDetached(ctx context.Context, tx pgx.Tx) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return tx.Commit(ctx)
}

// PointTransactionProto maps a ledger row to its API form.
func PointTransactionProto(r store.PointTransaction) *monarchv1.PointTransaction {
	return &monarchv1.PointTransaction{
		Id: uuid.UUID(r.ID.Bytes).String(), Delta: r.Delta, Reason: r.Reason, Ref: r.Ref,
		CreatedAt: timestamppb.New(r.CreatedAt.Time),
	}
}

// GetPointHistory pages the caller's ledger, newest first.
func (s *Service) GetPointHistory(ctx context.Context, req *connect.Request[monarchv1.GetPointHistoryRequest]) (*connect.Response[monarchv1.GetPointHistoryResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	page, size := int32(1), int32(20)
	if pr := req.Msg.Page; pr != nil {
		if pr.Page > 0 {
			page = int32(min(pr.Page, 1<<20))
		}
		if pr.PageSize > 0 {
			size = int32(pr.PageSize)
		}
	}
	// a consistent balance/total pair is not needed; reads are independent
	u, err := s.d.Queries.GetUserByID(ctx, pg(p.UserID))
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := s.d.Queries.CountPointTransactions(ctx, pg(p.UserID))
	if err != nil {
		return nil, s.internal(err)
	}
	rows, err := s.d.Queries.ListPointTransactions(ctx, store.ListPointTransactionsParams{
		UserID: pg(p.UserID), PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	out := make([]*monarchv1.PointTransaction, 0, len(rows))
	for _, r := range rows {
		out = append(out, PointTransactionProto(r))
	}
	return connect.NewResponse(&monarchv1.GetPointHistoryResponse{
		Transactions: out, Balance: u.Points,
		Page: &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

package game

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/points"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

// AnnulGame annuls a finished game.
func (a *AdminService) AnnulGame(ctx context.Context, req *connect.Request[monarchv1.AnnulGameRequest]) (*connect.Response[monarchv1.AnnulGameResponse], error) {
	id, err := uuid.Parse(req.Msg.GameId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	g, err := a.s.Annul(ctx, id, req.Msg.Reason)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.AnnulGameResponse{Game: g}), nil
}

type annulBefore struct {
	Result         string           `json:"result"`
	Termination    string           `json:"termination"`
	RatingDeltas   map[string]int32 `json:"rating_deltas"`
	PointsRefunded map[string]int64 `json:"points_refunded"`
	// RatingNotReverted lists players whose rating was reset after this game
	// ended: their Elo delta is not given back.
	RatingNotReverted map[string]int32 `json:"rating_not_reverted,omitempty"`
}

type annulAfter struct {
	Termination string `json:"termination"`
}

// refund is one reversed win award, published after commit.
type refund struct {
	user    uuid.UUID
	delta   int64
	balance int64
}

// Annul reverses a finished game on behalf of staff: ratings and win points
// are given back (the balance may go negative; a player whose rating was reset
// after the game ended keeps the reset rating), the game becomes annulled
// with no result, and an 'annul' outbox row makes the progression worker
// reverse XP and rank points. It is safe against a concurrent 'finish'
// outbox run: this transaction never touches the 'finish' row, and the worker
// reconciles the two kinds. Lock order: game, users ascending, ratings
// ascending. The audit entry is recorded in the same transaction.
func (s *Service) Annul(ctx context.Context, id uuid.UUID, reason string) (*monarchv1.Game, error) {
	if _, err := s.d.Settings.Get(ctx); err != nil { // before Begin, by convention
		return nil, s.internal(err)
	}
	actor, ok := principal.From(ctx)
	if !ok {
		return nil, s.internal(errors.New("annul: no principal in context"))
	}
	now := s.d.Now()
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)

	g, err := q.LockGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if g.Status != "finished" || g.Termination.String == "annulled" {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgCannotAnnul)
	}

	var ids []uuid.UUID
	for _, uid := range []uuid.UUID{uuidOf(g.WhiteID), uuidOf(g.BlackID)} {
		if uid != uuid.Nil {
			ids = append(ids, uid)
		}
	}
	slices.SortFunc(ids, func(a, b uuid.UUID) int { return bytes.Compare(a[:], b[:]) })
	for _, uid := range ids {
		if _, err := q.LockUserRow(ctx, pg(uid)); err != nil {
			return nil, s.internal(fmt.Errorf("lock user: %w", err))
		}
	}

	before := annulBefore{
		Result: g.Result.String, Termination: g.Termination.String,
		RatingDeltas: map[string]int32{}, PointsRefunded: map[string]int64{},
		RatingNotReverted: map[string]int32{},
	}
	changes, err := q.ListActiveRatingChanges(ctx, g.ID) // ascending user_id
	if err != nil {
		return nil, s.internal(fmt.Errorf("list rating changes: %w", err))
	}
	for _, c := range changes {
		if _, err := q.LockRating(ctx, store.LockRatingParams{UserID: c.UserID, Category: c.Category}); err != nil {
			return nil, s.internal(fmt.Errorf("lock rating: %w", err))
		}
		superseded, err := q.IsRatingChangeSuperseded(ctx, store.IsRatingChangeSupersededParams{GameID: g.ID, UserID: c.UserID, Category: c.Category})
		if err != nil {
			return nil, s.internal(fmt.Errorf("check superseded: %w", err))
		}
		if superseded {
			// An admin reset this rating after the game: it no longer contains this delta.
			before.RatingNotReverted[uuidOf(c.UserID).String()] = c.Delta
			continue
		}
		if err := q.RevertRating(ctx, store.RevertRatingParams{UserID: c.UserID, Category: c.Category, Delta: c.Delta, Now: ptz(now)}); err != nil {
			return nil, s.internal(fmt.Errorf("revert rating: %w", err))
		}
		before.RatingDeltas[uuidOf(c.UserID).String()] = c.Delta
	}
	if len(changes) > 0 {
		if err := q.AnnulRatingChanges(ctx, store.AnnulRatingChangesParams{GameID: g.ID, Now: ptz(now)}); err != nil {
			return nil, s.internal(fmt.Errorf("annul rating changes: %w", err))
		}
	}

	wins, err := q.ListGameWinTransactions(ctx, store.ListGameWinTransactionsParams{UserIds: pgIDs(ids), Ref: id.String()})
	if err != nil {
		return nil, s.internal(fmt.Errorf("list win transactions: %w", err))
	}
	var refunds []refund
	for _, w := range wins {
		bal, err := points.Apply(ctx, q, points.Entry{
			UserID: uuidOf(w.UserID), Delta: -w.Delta, Reason: points.ReasonAnnul, Ref: id.String(),
			CreatedBy: &actor.UserID, Now: now,
		})
		if err != nil {
			return nil, s.internal(err)
		}
		before.PointsRefunded[uuidOf(w.UserID).String()] += w.Delta
		refunds = append(refunds, refund{user: uuidOf(w.UserID), delta: -w.Delta, balance: bal})
	}

	ann, err := q.AnnulGame(ctx, store.AnnulGameParams{ID: g.ID, Now: ptz(now)})
	if err != nil {
		return nil, s.internal(fmt.Errorf("annul game: %w", err))
	}
	if err := q.InsertProgressionOutbox(ctx, store.InsertProgressionOutboxParams{GameID: g.ID, Kind: "annul", Now: ptz(now)}); err != nil {
		return nil, s.internal(fmt.Errorf("outbox: %w", err))
	}
	if err := audit.Record(ctx, q, now, audit.Entry{
		Action: audit.ActionGameAnnul, TargetType: audit.TargetGame, TargetID: id.String(),
		Before: before, After: annulAfter{Termination: "annulled"}, Reason: reason,
	}); err != nil {
		return nil, s.internal(err)
	}
	white, black, err := s.loadPlayers(ctx, q, ann, map[uuid.UUID]*store.User{})
	if err != nil {
		return nil, s.internal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, s.internal(err)
	}

	pctx := context.WithoutCancel(ctx)
	for _, r := range refunds {
		ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_PointsChanged{PointsChanged: &monarchv1.PointsChanged{
			Delta: r.delta, Balance: r.balance, Reason: points.ReasonAnnul,
		}}}
		if err := s.d.Bus.Publish(pctx, realtime.UserTopic(r.user), ev); err != nil {
			s.d.Log.Error("publish PointsChanged", "err", err, "user", r.user)
		}
	}
	out := toStaffProto(ann, white, black, nil, uuid.Nil)
	out.Code = ann.Code.String
	return out, nil
}

func pgIDs(ids []uuid.UUID) []pgtype.UUID {
	out := make([]pgtype.UUID, len(ids))
	for i, id := range ids {
		out[i] = pg(id)
	}
	return out
}

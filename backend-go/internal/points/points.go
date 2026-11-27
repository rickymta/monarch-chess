// Package points is the append-only point ledger (point_transactions), win
// rewards and the daily cap.
package points

import (
	"context"
	"fmt"
	"time"
	_ "time/tzdata" // Asia/Ho_Chi_Minh must resolve in minimal images

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// Ledger reasons; they match the CHECK constraint on point_transactions.
const (
	ReasonGameWin     = "game_win"
	ReasonPurchase    = "purchase"
	ReasonAdminAdjust = "admin_adjust"
	ReasonAnnul       = "annul"
)

// Entry is one ledger line.
type Entry struct {
	UserID      uuid.UUID
	Delta       int64
	Reason, Ref string
	CreatedBy   *uuid.UUID
	Now         time.Time
}

func pg(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

// Apply appends a ledger row and updates users.points, returning the new
// balance. q must be bound to the caller's transaction.
func Apply(ctx context.Context, q *store.Queries, e Entry) (int64, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return 0, fmt.Errorf("new id: %w", err)
	}
	var by pgtype.UUID
	if e.CreatedBy != nil {
		by = pg(*e.CreatedBy)
	}
	if err := q.InsertPointTransaction(ctx, store.InsertPointTransactionParams{
		ID: pg(id), UserID: pg(e.UserID), Delta: e.Delta, Reason: e.Reason, Ref: e.Ref,
		CreatedBy: by, CreatedAt: pgtype.Timestamptz{Time: e.Now.UTC(), Valid: true},
	}); err != nil {
		return 0, fmt.Errorf("insert point transaction: %w", err)
	}
	bal, err := q.AddUserPoints(ctx, store.AddUserPointsParams{ID: pg(e.UserID), Delta: e.Delta})
	if err != nil {
		return 0, fmt.Errorf("update user points: %w", err)
	}
	return bal, nil
}

// AwardWin grants win points up to the daily cap (Vietnam day). It locks the
// user row so concurrent awards serialize. q must be bound to the caller's
// transaction. When nothing is awarded no ledger row is written and the
// current balance is returned.
func AwardWin(ctx context.Context, q *store.Queries, userID, gameID uuid.UUID, s settings.Snapshot, now time.Time) (awarded, balance int64, err error) {
	balance, err = q.LockUser(ctx, pg(userID))
	if err != nil {
		return 0, 0, fmt.Errorf("lock user: %w", err)
	}
	got, err := q.SumPointsSince(ctx, store.SumPointsSinceParams{
		UserID: pg(userID), Reason: ReasonGameWin,
		Since: pgtype.Timestamptz{Time: DayStartVN(now), Valid: true},
	})
	if err != nil {
		return 0, 0, fmt.Errorf("sum daily wins: %w", err)
	}
	amount := min(s.WinPoints, s.DailyWinPointsCap-got)
	if amount <= 0 {
		return 0, balance, nil
	}
	balance, err = Apply(ctx, q, Entry{
		UserID: userID, Delta: amount, Reason: ReasonGameWin, Ref: gameID.String(), Now: now,
	})
	if err != nil {
		return 0, 0, err
	}
	return amount, balance, nil
}

var vn = mustLoc("Asia/Ho_Chi_Minh")

func mustLoc(name string) *time.Location {
	l, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return l
}

// DayStartVN returns the UTC instant of 00:00 Vietnam time on now's local day.
func DayStartVN(now time.Time) time.Time {
	y, m, d := now.In(vn).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, vn).UTC()
}

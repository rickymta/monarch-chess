package game

import (
	"context"
	"time"

	"monarch/backend/internal/settings"
)

// ForfeitForTest exposes forfeit so a test can drive the online re-check
// without racing the Tick that precedes it.
func (w *AbandonWatcher) ForfeitForTest(ctx context.Context, id [16]byte, overdue [2]bool, snap settings.Snapshot, now time.Time) error {
	return w.forfeit(ctx, id, overdue, snap, now)
}

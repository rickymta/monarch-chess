package matchmaking

// SetAfterClaimForTest installs a hook that runs right after a successful Claim.
func (w *Worker) SetAfterClaimForTest(f func()) { w.afterClaim = f }

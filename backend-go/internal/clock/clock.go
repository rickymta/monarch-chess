// Package clock holds the server-authoritative clock arithmetic: remaining
// time, increments and the next deadline_at. It is pure and has no I/O.
package clock

import "time"

// Control is a time control. Zero Initial and Increment means unlimited.
type Control struct {
	Initial, Increment time.Duration
}

// Unlimited reports whether the control has no time limit.
func (c Control) Unlimited() bool { return c.Initial == 0 && c.Increment == 0 }

// State is the clock state before a move is applied.
type State struct {
	WhiteMs, BlackMs int64
	Ply              int
	TurnStartedAt    time.Time
}

// Result is the clock state after a move.
type Result struct {
	WhiteMs, BlackMs, MoverMs int64
	Flagged                   bool
	Deadline                  *time.Time
}

// OnMove applies a move made at now. White moves when Ply is even. The first
// two plies neither consume time nor earn an increment.
func OnMove(c Control, s State, now time.Time, firstMove time.Duration) Result {
	white := s.Ply%2 == 0
	r := Result{WhiteMs: s.WhiteMs, BlackMs: s.BlackMs}
	mover := s.BlackMs
	if white {
		mover = s.WhiteMs
	}

	if s.Ply >= 2 && !c.Unlimited() {
		elapsed := max(now.Sub(s.TurnStartedAt).Milliseconds(), 0)
		rem := mover - elapsed
		if rem <= 0 {
			r.Flagged = true
			return r
		}
		mover = rem + c.Increment.Milliseconds()
	}
	if white {
		r.WhiteMs = mover
	} else {
		r.BlackMs = mover
	}
	r.MoverMs = mover

	switch {
	case s.Ply+1 < 2:
		d := now.Add(firstMove)
		r.Deadline = &d
	case c.Unlimited():
	default:
		next := r.WhiteMs
		if white {
			next = r.BlackMs
		}
		d := now.Add(time.Duration(next) * time.Millisecond)
		r.Deadline = &d
	}
	return r
}

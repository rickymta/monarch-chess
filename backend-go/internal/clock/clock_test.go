package clock

import (
	"testing"
	"time"
)

func TestOnMove(t *testing.T) {
	t0 := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	fm := 30 * time.Second
	ctl := Control{Initial: 180 * time.Second, Increment: 2 * time.Second}
	at := func(d time.Duration) *time.Time { v := t0.Add(d); return &v }

	tests := []struct {
		name         string
		c            Control
		s            State
		elapsed      time.Duration
		white, black int64
		mover        int64
		flagged      bool
		deadline     *time.Time
	}{
		{"ply0", ctl, State{180000, 180000, 0, t0}, 10 * time.Second, 180000, 180000, 180000, false, at(fm)},
		{"ply1", ctl, State{180000, 180000, 1, t0}, 5 * time.Second, 180000, 180000, 180000, false, at(180000 * time.Millisecond)},
		{"ply2 increment", ctl, State{180000, 170000, 2, t0}, 1500 * time.Millisecond, 180500, 170000, 180500, false, at(170000 * time.Millisecond)},
		{"ply3 flag", ctl, State{180000, 1000, 3, t0}, time.Second, 180000, 1000, 0, true, nil},
		{"ply3 survives", ctl, State{180000, 1000, 3, t0}, 999 * time.Millisecond, 180000, 2001, 2001, false, at(180000 * time.Millisecond)},
		{"unlimited ply5", Control{}, State{0, 0, 5, t0}, time.Hour, 0, 0, 0, false, nil},
		{"unlimited ply0", Control{}, State{0, 0, 0, t0}, time.Hour, 0, 0, 0, false, at(fm)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			now := t0.Add(tt.elapsed)
			r := OnMove(tt.c, tt.s, now, fm)
			if r.WhiteMs != tt.white || r.BlackMs != tt.black || r.MoverMs != tt.mover || r.Flagged != tt.flagged {
				t.Fatalf("got %+v", r)
			}
			if tt.deadline == nil {
				if r.Deadline != nil {
					t.Fatalf("deadline = %v, want nil", r.Deadline)
				}
				return
			}
			want := now.Add(tt.deadline.Sub(t0))
			if r.Deadline == nil || !r.Deadline.Equal(want) {
				t.Fatalf("deadline = %v, want %v", r.Deadline, want)
			}
		})
	}
}

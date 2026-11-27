// Package settings reads runtime-configurable settings from the settings
// table (key + jsonb), falling back to built-in defaults.
package settings

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"monarch/backend/internal/store"
)

// TimeControl is a clock format: initial time plus per-move increment.
type TimeControl struct {
	InitialSeconds, IncrementSeconds uint32
}

// Snapshot is the effective settings at one point in time.
type Snapshot struct {
	TimeControls                                    []TimeControl
	WinPoints, DailyWinPointsCap                    int64
	DisconnectTimeout, FirstMoveTimeout, RoomExpiry time.Duration
}

// Defaults returns the built-in settings.
func Defaults() Snapshot {
	return Snapshot{
		TimeControls: []TimeControl{
			{60, 0}, {120, 1}, {180, 0}, {180, 2}, {300, 0}, {300, 3}, {600, 0}, {600, 5}, {900, 10},
		},
		WinPoints:         10,
		DailyWinPointsCap: 100,
		DisconnectTimeout: 60 * time.Second,
		FirstMoveTimeout:  30 * time.Second,
		RoomExpiry:        30 * time.Minute,
	}
}

// Allows reports whether tc is in the configured format list. Unlimited
// rooms are handled by the caller.
func (s Snapshot) Allows(tc TimeControl) bool { return slices.Contains(s.TimeControls, tc) }

// keys maps a settings key to its parser; a parser validates the raw JSON and
// applies it to the snapshot, or returns an error to keep the default.
var keys = map[string]func(s *Snapshot, raw json.RawMessage) error{
	"time_controls": func(s *Snapshot, raw json.RawMessage) error {
		var in []struct {
			Initial   *int64 `json:"initial_seconds"`
			Increment *int64 `json:"increment_seconds"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return err
		}
		if len(in) == 0 {
			return fmt.Errorf("empty list")
		}
		out := make([]TimeControl, 0, len(in))
		for _, e := range in {
			if e.Initial == nil || e.Increment == nil || *e.Initial < 0 || *e.Increment < 0 ||
				*e.Initial > 1<<31 || *e.Increment > 1<<31 {
				return fmt.Errorf("invalid time control")
			}
			out = append(out, TimeControl{uint32(*e.Initial), uint32(*e.Increment)})
		}
		s.TimeControls = out
		return nil
	},
	"win_points":                 intKey(func(s *Snapshot, n int64) { s.WinPoints = n }, 0),
	"daily_win_points_cap":       intKey(func(s *Snapshot, n int64) { s.DailyWinPointsCap = n }, 0),
	"disconnect_timeout_seconds": intKey(func(s *Snapshot, n int64) { s.DisconnectTimeout = time.Duration(n) * time.Second }, 1),
	"first_move_timeout_seconds": intKey(func(s *Snapshot, n int64) { s.FirstMoveTimeout = time.Duration(n) * time.Second }, 1),
	"room_expiry_minutes":        intKey(func(s *Snapshot, n int64) { s.RoomExpiry = time.Duration(n) * time.Minute }, 1),
}

// intKey builds a parser for an integer setting with a lower bound.
func intKey(set func(*Snapshot, int64), min int64) func(*Snapshot, json.RawMessage) error {
	return func(s *Snapshot, raw json.RawMessage) error {
		var p *int64
		if err := json.Unmarshal(raw, &p); err != nil {
			return err
		}
		if p == nil {
			return fmt.Errorf("null value")
		}
		n := *p
		if n < min || n > 1<<31 {
			return fmt.Errorf("out of range: %d", n)
		}
		set(s, n)
		return nil
	}
}

// Store reads settings with a short cache.
type Store struct {
	q   *store.Queries
	ttl time.Duration
	log *slog.Logger

	mu      sync.Mutex
	cached  Snapshot
	expires time.Time
}

// NewStore returns a Store; ttl <= 0 means 5 seconds.
func NewStore(q *store.Queries, ttl time.Duration, log *slog.Logger) *Store {
	if ttl <= 0 {
		ttl = 5 * time.Second
	}
	return &Store{q: q, ttl: ttl, log: log}
}

// Get returns the effective settings: defaults overridden by valid rows.
func (s *Store) Get(ctx context.Context) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Now().Before(s.expires) {
		return s.cached, nil
	}
	rows, err := s.q.ListSettings(ctx)
	if err != nil {
		return Snapshot{}, fmt.Errorf("list settings: %w", err)
	}
	snap := Defaults()
	for _, r := range rows {
		parse, ok := keys[r.Key]
		if !ok {
			continue
		}
		if err := parse(&snap, r.Value); err != nil {
			s.log.Warn("invalid setting, keeping default", "key", r.Key, "err", err)
		}
	}
	s.cached, s.expires = snap, time.Now().Add(s.ttl)
	return snap, nil
}

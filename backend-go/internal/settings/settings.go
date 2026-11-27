// Package settings reads runtime-configurable settings from the settings
// table (key + jsonb), falling back to built-in defaults.
package settings

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/text/unicode/norm"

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

	XPWin, XPDraw, XPLoss, DailyXPCap                     int
	RankWin, RankDraw, RankLoss                           int
	RankUpsetBonusPerTier, RankUpsetBonusMax              int
	SeasonMinGames, RankMinPly, RankDailyGamesPerOpponent int
	// LevelRewards and SeasonRewards reference reward_only catalog items.
	// Matchmaking widening window and Elo farming cap.
	MMInitialRange, MMRangeStep                     int
	MMRangeStepEvery, MMAnyAfter, MMRematchCooldown time.Duration
	EloDailyGamesPerOpponent                        int
	Maintenance                                     bool
	MaintenanceMessage, Banner                      string
	LevelRewards                                    []LevelReward
	// Chat: banned words (lowercase, masked with '*') and how long messages
	// are kept, in days.
	ChatBannedWords                                []string
	ChatGlobalRetentionDays, ChatGameRetentionDays int
	SeasonRewards                                  map[string]string // tier key (ma, tuong, xe, hau, vua) -> item id
}

// LevelReward grants ItemID when a player reaches Level.
type LevelReward struct {
	Level  int
	ItemID string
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

		XPWin: 30, XPDraw: 20, XPLoss: 10, DailyXPCap: 300,
		RankWin: 20, RankDraw: 3, RankLoss: 15,
		RankUpsetBonusPerTier: 5, RankUpsetBonusMax: 15,
		SeasonMinGames: 10, RankMinPly: 20, RankDailyGamesPerOpponent: 3,

		MMInitialRange: 100, MMRangeStep: 50,
		MMRangeStepEvery: 5 * time.Second, MMAnyAfter: 30 * time.Second, MMRematchCooldown: 120 * time.Second,
		EloDailyGamesPerOpponent: 3,
		LevelRewards:             []LevelReward{},

		ChatBannedWords:         slices.Clone(DefaultChatBannedWords),
		ChatGlobalRetentionDays: 30, ChatGameRetentionDays: 180,
		SeasonRewards: map[string]string{},
	}
}

// DefaultChatBannedWords is the built-in word list masked in chat.
var DefaultChatBannedWords = []string{
	"đm", "đmm", "đcm", "vcl", "vkl", "vl", "clgt", "địt", "đụ", "lồn", "buồi", "cặc", "đéo",
	"fuck", "fucking", "shit", "bitch",
}

// MaxChatRetentionDays bounds the chat retention settings (ten years).
const MaxChatRetentionDays = 3650

// Limits of the chat_banned_words setting.
const (
	MaxChatBannedWords   = 500
	MaxChatBannedWordLen = 40 // runes
)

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
			tc := TimeControl{uint32(*e.Initial), uint32(*e.Increment)}
			if tc.InitialSeconds == 0 && tc.IncrementSeconds == 0 {
				return fmt.Errorf("time control 0+0")
			}
			if slices.Contains(out, tc) {
				return fmt.Errorf("duplicate time control %d+%d", tc.InitialSeconds, tc.IncrementSeconds)
			}
			out = append(out, tc)
		}
		s.TimeControls = out
		return nil
	},
	"win_points":                 intKey(func(s *Snapshot, n int64) { s.WinPoints = n }, 0),
	"daily_win_points_cap":       intKey(func(s *Snapshot, n int64) { s.DailyWinPointsCap = n }, 0),
	"disconnect_timeout_seconds": intKey(func(s *Snapshot, n int64) { s.DisconnectTimeout = time.Duration(n) * time.Second }, 1),
	"first_move_timeout_seconds": intKey(func(s *Snapshot, n int64) { s.FirstMoveTimeout = time.Duration(n) * time.Second }, 1),
	"room_expiry_minutes":        intKey(func(s *Snapshot, n int64) { s.RoomExpiry = time.Duration(n) * time.Minute }, 1),

	"xp_win":                        intKey(func(s *Snapshot, n int64) { s.XPWin = int(n) }, 0),
	"xp_draw":                       intKey(func(s *Snapshot, n int64) { s.XPDraw = int(n) }, 0),
	"xp_loss":                       intKey(func(s *Snapshot, n int64) { s.XPLoss = int(n) }, 0),
	"daily_xp_cap":                  intKey(func(s *Snapshot, n int64) { s.DailyXPCap = int(n) }, 0),
	"rank_win":                      intKey(func(s *Snapshot, n int64) { s.RankWin = int(n) }, 0),
	"rank_draw":                     intKey(func(s *Snapshot, n int64) { s.RankDraw = int(n) }, 0),
	"rank_loss":                     intKey(func(s *Snapshot, n int64) { s.RankLoss = int(n) }, 0),
	"rank_upset_bonus_per_tier":     intKey(func(s *Snapshot, n int64) { s.RankUpsetBonusPerTier = int(n) }, 0),
	"rank_upset_bonus_max":          intKey(func(s *Snapshot, n int64) { s.RankUpsetBonusMax = int(n) }, 0),
	"season_min_games":              intKey(func(s *Snapshot, n int64) { s.SeasonMinGames = int(n) }, 0),
	"rank_min_ply":                  intKey(func(s *Snapshot, n int64) { s.RankMinPly = int(n) }, 0),
	"rank_daily_games_per_opponent": intKey(func(s *Snapshot, n int64) { s.RankDailyGamesPerOpponent = int(n) }, 1),
	"mm_initial_range":              intKey(func(s *Snapshot, n int64) { s.MMInitialRange = int(n) }, 0),
	"mm_range_step":                 intKey(func(s *Snapshot, n int64) { s.MMRangeStep = int(n) }, 0),
	"mm_range_step_seconds":         intKey(func(s *Snapshot, n int64) { s.MMRangeStepEvery = time.Duration(n) * time.Second }, 1),
	"mm_any_after_seconds":          intKey(func(s *Snapshot, n int64) { s.MMAnyAfter = time.Duration(n) * time.Second }, 1),
	"mm_rematch_cooldown_seconds":   intKey(func(s *Snapshot, n int64) { s.MMRematchCooldown = time.Duration(n) * time.Second }, 0),
	"elo_daily_games_per_opponent":  intKey(func(s *Snapshot, n int64) { s.EloDailyGamesPerOpponent = int(n) }, 1),
	"chat_banned_words": func(s *Snapshot, raw json.RawMessage) error {
		var in []string
		if err := json.Unmarshal(raw, &in); err != nil {
			return err
		}
		if in == nil {
			return fmt.Errorf("null value")
		}
		if len(in) > MaxChatBannedWords {
			return fmt.Errorf("more than %d words", MaxChatBannedWords)
		}
		out := make([]string, 0, len(in))
		for _, w := range in {
			w = strings.ToLower(strings.TrimSpace(norm.NFC.String(w)))
			if n := utf8.RuneCountInString(w); n < 1 || n > MaxChatBannedWordLen {
				return fmt.Errorf("a word must have 1-%d characters", MaxChatBannedWordLen)
			}
			if !slices.Contains(out, w) {
				out = append(out, w)
			}
		}
		s.ChatBannedWords = out
		return nil
	},
	"chat_global_retention_days": boundedIntKey(func(s *Snapshot, n int64) { s.ChatGlobalRetentionDays = int(n) }, 1, MaxChatRetentionDays),
	"chat_game_retention_days":   boundedIntKey(func(s *Snapshot, n int64) { s.ChatGameRetentionDays = int(n) }, 1, MaxChatRetentionDays),
	"maintenance": func(s *Snapshot, raw json.RawMessage) error {
		var in struct {
			Enabled *bool   `json:"enabled"`
			Message *string `json:"message"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return err
		}
		if in.Enabled == nil || in.Message == nil || utf8.RuneCountInString(*in.Message) > MaxTextLen {
			return fmt.Errorf("invalid maintenance value")
		}
		s.Maintenance, s.MaintenanceMessage = *in.Enabled, *in.Message
		return nil
	},
	"announcement_banner": func(s *Snapshot, raw json.RawMessage) error {
		var in *string
		if err := json.Unmarshal(raw, &in); err != nil {
			return err
		}
		if in == nil || utf8.RuneCountInString(*in) > MaxTextLen {
			return fmt.Errorf("invalid banner")
		}
		s.Banner = *in
		return nil
	},
	"level_rewards": func(s *Snapshot, raw json.RawMessage) error {
		var in []struct {
			Level  *int64  `json:"level"`
			ItemID *string `json:"item_id"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return err
		}
		if in == nil {
			return fmt.Errorf("null value")
		}
		out := make([]LevelReward, 0, len(in))
		for _, e := range in {
			if e.Level == nil || e.ItemID == nil || *e.Level < 2 || *e.Level > 1<<31 || *e.ItemID == "" {
				return fmt.Errorf("invalid level reward")
			}
			if slices.ContainsFunc(out, func(r LevelReward) bool { return r.Level == int(*e.Level) }) {
				return fmt.Errorf("duplicate level %d", *e.Level)
			}
			out = append(out, LevelReward{Level: int(*e.Level), ItemID: *e.ItemID})
		}
		s.LevelRewards = out
		return nil
	},
	"season_rewards": func(s *Snapshot, raw json.RawMessage) error {
		var in map[string]string
		if err := json.Unmarshal(raw, &in); err != nil {
			return err
		}
		if in == nil {
			return fmt.Errorf("null value")
		}
		for tier, item := range in {
			if !slices.Contains(rewardTiers, tier) || item == "" {
				return fmt.Errorf("invalid season reward %q", tier)
			}
		}
		s.SeasonRewards = in
		return nil
	},
}

// MaxTextLen caps the maintenance message and the banner (characters).
const MaxTextLen = 500

// rewardTiers are the tier keys that can carry a season reward (not Pawn).
var rewardTiers = []string{"ma", "tuong", "xe", "hau", "vua"}

// rewardItemIDs lists the item ids a reward setting references.
func rewardItemIDs(s Snapshot) []string {
	var ids []string
	for _, r := range s.LevelRewards {
		ids = append(ids, r.ItemID)
	}
	for _, id := range s.SeasonRewards {
		ids = append(ids, id)
	}
	return ids
}

// intKey builds a parser for an integer setting with a lower bound.
func intKey(set func(*Snapshot, int64), min int64) func(*Snapshot, json.RawMessage) error {
	return boundedIntKey(set, min, 1<<31)
}

// boundedIntKey builds a parser for an integer setting within [min, max].
func boundedIntKey(set func(*Snapshot, int64), min, max int64) func(*Snapshot, json.RawMessage) error {
	return func(s *Snapshot, raw json.RawMessage) error {
		var p *int64
		if err := json.Unmarshal(raw, &p); err != nil {
			return err
		}
		if p == nil {
			return fmt.Errorf("null value")
		}
		n := *p
		if n < min || n > max {
			return fmt.Errorf("out of range: %d", n)
		}
		set(s, n)
		return nil
	}
}

// Validate parses raw for key into a copy of base and checks that every
// reward item it references is reward_only. Get, Set and the admin service
// share it, so a value accepted by Set is always accepted by Get.
func Validate(base Snapshot, key string, raw json.RawMessage, rewardOnly []string) (Snapshot, error) {
	parse, ok := keys[key]
	if !ok {
		return base, fmt.Errorf("unknown setting %q", key)
	}
	next := base
	if err := parse(&next, raw); err != nil {
		return base, err
	}
	for _, id := range rewardItemIDs(next) {
		if !slices.Contains(rewardOnly, id) {
			return base, fmt.Errorf("item %q does not exist or is not reward_only", id)
		}
	}
	return next, nil
}

// Encode returns every setting key with the JSON value its parser accepts, so
// Validate(Defaults(), k, Encode(s)[k]) reproduces s for each key.
func Encode(s Snapshot) map[string]json.RawMessage {
	type tc struct {
		Initial   uint32 `json:"initial_seconds"`
		Increment uint32 `json:"increment_seconds"`
	}
	type lr struct {
		Level  int    `json:"level"`
		ItemID string `json:"item_id"`
	}
	tcs := make([]tc, 0, len(s.TimeControls))
	for _, c := range s.TimeControls {
		tcs = append(tcs, tc{c.InitialSeconds, c.IncrementSeconds})
	}
	lrs := make([]lr, 0, len(s.LevelRewards))
	for _, r := range s.LevelRewards {
		lrs = append(lrs, lr{r.Level, r.ItemID})
	}
	season := s.SeasonRewards
	if season == nil {
		season = map[string]string{}
	}
	words := s.ChatBannedWords
	if words == nil {
		words = []string{}
	}
	secs := func(d time.Duration) int64 { return int64(d / time.Second) }
	vals := map[string]any{
		"time_controls":                 tcs,
		"win_points":                    s.WinPoints,
		"daily_win_points_cap":          s.DailyWinPointsCap,
		"disconnect_timeout_seconds":    secs(s.DisconnectTimeout),
		"first_move_timeout_seconds":    secs(s.FirstMoveTimeout),
		"room_expiry_minutes":           int64(s.RoomExpiry / time.Minute),
		"xp_win":                        s.XPWin,
		"xp_draw":                       s.XPDraw,
		"xp_loss":                       s.XPLoss,
		"daily_xp_cap":                  s.DailyXPCap,
		"rank_win":                      s.RankWin,
		"rank_draw":                     s.RankDraw,
		"rank_loss":                     s.RankLoss,
		"rank_upset_bonus_per_tier":     s.RankUpsetBonusPerTier,
		"rank_upset_bonus_max":          s.RankUpsetBonusMax,
		"season_min_games":              s.SeasonMinGames,
		"rank_min_ply":                  s.RankMinPly,
		"rank_daily_games_per_opponent": s.RankDailyGamesPerOpponent,
		"mm_initial_range":              s.MMInitialRange,
		"mm_range_step":                 s.MMRangeStep,
		"mm_range_step_seconds":         secs(s.MMRangeStepEvery),
		"mm_any_after_seconds":          secs(s.MMAnyAfter),
		"mm_rematch_cooldown_seconds":   secs(s.MMRematchCooldown),
		"elo_daily_games_per_opponent":  s.EloDailyGamesPerOpponent,
		"maintenance": struct {
			Enabled bool   `json:"enabled"`
			Message string `json:"message"`
		}{s.Maintenance, s.MaintenanceMessage},
		"announcement_banner":        s.Banner,
		"chat_banned_words":          words,
		"chat_global_retention_days": s.ChatGlobalRetentionDays,
		"chat_game_retention_days":   s.ChatGameRetentionDays,
		"level_rewards":              lrs,
		"season_rewards":             season,
	}
	out := make(map[string]json.RawMessage, len(vals))
	for k, v := range vals {
		raw, err := json.Marshal(v)
		if err != nil { // plain data types only; cannot fail
			panic(fmt.Sprintf("settings: encode %q: %v", k, err))
		}
		out[k] = raw
	}
	return out
}

// Effective returns every setting key with its effective JSON value.
func (s *Store) Effective(ctx context.Context) (map[string]json.RawMessage, error) {
	snap, err := s.Get(ctx)
	if err != nil {
		return nil, err
	}
	return Encode(snap), nil
}

// Store reads settings with a short cache.
type Store struct {
	q   *store.Queries
	ttl time.Duration
	log *slog.Logger
	now func() time.Time

	mu      sync.Mutex
	cached  Snapshot
	expires time.Time
}

// NewStore returns a Store; ttl <= 0 means 5 seconds.
func NewStore(q *store.Queries, ttl time.Duration, log *slog.Logger) *Store {
	if ttl <= 0 {
		ttl = 5 * time.Second
	}
	return &Store{q: q, ttl: ttl, log: log, now: func() time.Time { return time.Now().UTC() }}
}

// WithClock sets the clock used for updated_at timestamps and returns s.
func (s *Store) WithClock(now func() time.Time) *Store {
	s.now = now
	return s
}

// Set validates value with the key's parser, upserts it (by is the acting
// user; uuid.Nil stores NULL) and drops the cache. Unknown keys are rejected.
func (s *Store) Set(ctx context.Context, key string, value json.RawMessage, by uuid.UUID) error {
	if _, ok := keys[key]; !ok {
		return fmt.Errorf("unknown setting %q", key)
	}
	rewardOnly, err := s.q.ListRewardOnlyItemIDs(ctx)
	if err != nil {
		return fmt.Errorf("list reward items: %w", err)
	}
	if _, err := Validate(Defaults(), key, value, rewardOnly); err != nil {
		return fmt.Errorf("invalid value for %q: %w", key, err)
	}
	if err := s.q.UpsertSetting(ctx, store.UpsertSettingParams{
		Key: key, Value: value,
		UpdatedBy: pgtype.UUID{Bytes: by, Valid: by != uuid.Nil},
		Now:       pgtype.Timestamptz{Time: s.now(), Valid: true},
	}); err != nil {
		return fmt.Errorf("upsert setting: %w", err)
	}
	s.Invalidate()
	return nil
}

// Invalidate drops the cache so the next Get reads the database again.
func (s *Store) Invalidate() {
	s.mu.Lock()
	s.expires = time.Time{}
	s.mu.Unlock()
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
	rewardOnly, err := s.q.ListRewardOnlyItemIDs(ctx)
	if err != nil {
		return Snapshot{}, fmt.Errorf("list reward items: %w", err)
	}
	snap := Defaults()
	for _, r := range rows {
		if _, ok := keys[r.Key]; !ok {
			continue
		}
		next, err := Validate(snap, r.Key, r.Value, rewardOnly)
		if err != nil {
			s.log.Warn("invalid setting, keeping default", "key", r.Key, "err", err)
			continue
		}
		snap = next
	}
	s.cached, s.expires = snap, time.Now().Add(s.ttl)
	return snap, nil
}

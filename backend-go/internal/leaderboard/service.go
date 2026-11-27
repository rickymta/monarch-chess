package leaderboard

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/redis/go-redis/v9"
	"google.golang.org/protobuf/proto"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/progression"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/store"
)

const (
	topN         = 100
	minEloGames  = 10
	activeWindow = 30 * 24 * time.Hour
	defaultTTL   = 60 * time.Second
	defaultPage  = 50
	redisTimeout = time.Second
)

// Deps are the Service dependencies.
type Deps struct {
	Queries *store.Queries
	Redis   *redis.Client
	Now     func() time.Time
	Log     *slog.Logger
	// TTL is the cache lifetime; 0 means 60 s.
	TTL time.Duration
}

// Service implements monarchv1connect.LeaderboardServiceHandler.
type Service struct {
	monarchv1connect.UnimplementedLeaderboardServiceHandler
	d Deps
}

// NewService builds the service.
func NewService(d Deps) *Service {
	if d.TTL <= 0 {
		d.TTL = defaultTTL
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{d: d}
}

func ts(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t.UTC(), Valid: true} }

// InvalidateCache drops every cached leaderboard (best effort for callers: a
// failure only means the lists stay stale until their TTL ends).
func InvalidateCache(ctx context.Context, rdb *redis.Client) error {
	if rdb == nil {
		return nil
	}
	iter := rdb.Scan(ctx, 0, "lb:*", 100).Iterator()
	for iter.Next(ctx) {
		if err := rdb.Del(ctx, iter.Val()).Err(); err != nil {
			return err
		}
	}
	return iter.Err()
}

// GetLeaderboard serves the top-100 list, paged out of a cached full list.
func (s *Service) GetLeaderboard(ctx context.Context, req *connect.Request[monarchv1.GetLeaderboardRequest]) (*connect.Response[monarchv1.GetLeaderboardResponse], error) {
	cat, ok := rating.FromProto(req.Msg.Category)
	if !ok { // the validator already rejects this
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInternal)
	}
	var full *monarchv1.GetLeaderboardResponse
	var err error
	if req.Msg.Kind == monarchv1.LeaderboardKind_LEADERBOARD_KIND_SEASON_RANK {
		full, err = s.season(ctx, cat)
	} else {
		full, err = s.elo(ctx, cat)
	}
	if err != nil {
		return nil, err
	}

	page, size := uint32(1), uint32(defaultPage)
	if pr := req.Msg.Page; pr != nil {
		if pr.Page > 0 {
			page = min(pr.Page, 1<<20)
		}
		if pr.PageSize > 0 {
			size = pr.PageSize
		}
	}
	total := len(full.Entries)
	start := min((int(page)-1)*int(size), total)
	end := min(start+int(size), total)
	return connect.NewResponse(&monarchv1.GetLeaderboardResponse{
		Entries:  full.Entries[start:end],
		Page:     &monarchv1.PageInfo{Page: page, PageSize: size, Total: uint32(total)},
		SeasonId: full.SeasonId,
	}), nil
}

func (s *Service) elo(ctx context.Context, cat rating.Category) (*monarchv1.GetLeaderboardResponse, error) {
	return s.cached(ctx, "lb:elo:"+string(cat), func() (*monarchv1.GetLeaderboardResponse, error) {
		now := s.d.Now()
		rows, err := s.d.Queries.ListEloLeaderboard(ctx, store.ListEloLeaderboardParams{
			Category: string(cat), MinGames: minEloGames, ActiveSince: ts(now.Add(-activeWindow)),
			Now: ts(now), RowLimit: topN,
		})
		if err != nil {
			return nil, apperr.FromDB(err)
		}
		out := &monarchv1.GetLeaderboardResponse{}
		for i, r := range rows {
			out.Entries = append(out.Entries, &monarchv1.LeaderboardEntry{
				Rank: uint32(i + 1), User: summary(r.ID, r.DisplayName, r.Avatar, r.Role),
				Rating: r.Rating, Games: uint32(r.Games), Appearance: account.DecodeAppearance(r.AvatarAppearance),
			})
		}
		return out, nil
	})
}

// noSeason is the cached marker for "no active season".
const (
	activeSeasonKey = "lb:season:active"
	noSeason        = "none"
)

// activeSeason returns the active season id, cached in Redis for the same TTL
// as the lists so a cache hit costs no database query. At a season rollover
// the id may be stale for up to one TTL.
func (s *Service) activeSeason(ctx context.Context) (string, error) {
	if s.d.Redis != nil {
		rctx, cancel := context.WithTimeout(ctx, redisTimeout)
		v, err := s.d.Redis.Get(rctx, activeSeasonKey).Result()
		cancel()
		switch {
		case err == nil:
			if v == noSeason {
				return "", nil
			}
			return v, nil
		case !errors.Is(err, redis.Nil):
			s.d.Log.Warn("leaderboard: cache read failed", "key", activeSeasonKey, "err", err)
		}
	}
	id := noSeason
	season, err := s.d.Queries.GetActiveSeason(ctx)
	switch {
	case err == nil:
		id = season.ID
	case !errors.Is(err, pgx.ErrNoRows):
		return "", apperr.FromDB(err)
	}
	if s.d.Redis != nil {
		rctx, cancel := context.WithTimeout(ctx, redisTimeout)
		if err := s.d.Redis.Set(rctx, activeSeasonKey, id, s.d.TTL).Err(); err != nil {
			s.d.Log.Warn("leaderboard: cache write failed", "key", activeSeasonKey, "err", err)
		}
		cancel()
	}
	if id == noSeason {
		return "", nil
	}
	return id, nil
}

func (s *Service) season(ctx context.Context, cat rating.Category) (*monarchv1.GetLeaderboardResponse, error) {
	seasonID, err := s.activeSeason(ctx)
	if err != nil {
		return nil, err
	}
	if seasonID == "" {
		return &monarchv1.GetLeaderboardResponse{}, nil
	}
	return s.cached(ctx, fmt.Sprintf("lb:season:%s:%s", seasonID, cat), func() (*monarchv1.GetLeaderboardResponse, error) {
		rows, err := s.d.Queries.ListSeasonLeaderboard(ctx, store.ListSeasonLeaderboardParams{
			SeasonID: seasonID, Category: string(cat), Now: ts(s.d.Now()), RowLimit: topN,
		})
		if err != nil {
			return nil, apperr.FromDB(err)
		}
		out := &monarchv1.GetLeaderboardResponse{SeasonId: seasonID}
		for i, r := range rows {
			tier, div := progression.TierOf(int(r.Points))
			out.Entries = append(out.Entries, &monarchv1.LeaderboardEntry{
				Rank: uint32(i + 1), User: summary(r.ID, r.DisplayName, r.Avatar, r.Role),
				Games: uint32(r.Games), Tier: tier.Proto(), Division: uint32(div), RankPoints: r.Points,
				Appearance: account.DecodeAppearance(r.AvatarAppearance),
			})
		}
		return out, nil
	})
}

func summary(id pgtype.UUID, name, avatar, role string) *monarchv1.UserSummary {
	return account.Summary(store.User{ID: id, DisplayName: name, Avatar: avatar, Role: role})
}

// cached returns the list stored under key, loading and storing it on a miss.
// Redis failures fall back to load and are only logged.
func (s *Service) cached(ctx context.Context, key string, load func() (*monarchv1.GetLeaderboardResponse, error)) (*monarchv1.GetLeaderboardResponse, error) {
	if s.d.Redis != nil {
		rctx, cancel := context.WithTimeout(ctx, redisTimeout)
		b, err := s.d.Redis.Get(rctx, key).Bytes()
		cancel()
		switch {
		case err == nil:
			var out monarchv1.GetLeaderboardResponse
			if proto.Unmarshal(b, &out) == nil {
				return &out, nil
			}
			s.d.Log.Warn("leaderboard: bad cache entry", "key", key)
		case !errors.Is(err, redis.Nil):
			s.d.Log.Warn("leaderboard: cache read failed", "key", key, "err", err)
		}
	}
	out, err := load()
	if err != nil {
		return nil, err
	}
	if s.d.Redis != nil {
		if b, err := proto.Marshal(out); err == nil {
			rctx, cancel := context.WithTimeout(ctx, redisTimeout)
			if err := s.d.Redis.Set(rctx, key, b, s.d.TTL).Err(); err != nil {
				s.d.Log.Warn("leaderboard: cache write failed", "key", key, "err", err)
			}
			cancel()
		}
	}
	return out, nil
}

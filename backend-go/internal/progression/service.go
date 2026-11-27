package progression

import (
	"context"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// Deps are the collaborators of the Worker and the SeasonService.
type Deps struct {
	Pool     *pgxpool.Pool
	Queries  *store.Queries
	Bus      *realtime.Bus
	Settings *settings.Store
	Now      func() time.Time
	Log      *slog.Logger
}

// SeasonService implements monarchv1connect.SeasonServiceHandler.
type SeasonService struct {
	monarchv1connect.UnimplementedSeasonServiceHandler
	d Deps
}

var _ monarchv1connect.SeasonServiceHandler = (*SeasonService)(nil)

// NewSeasonService returns the season service.
func NewSeasonService(d Deps) *SeasonService {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &SeasonService{d: d}
}

// GetCurrentSeason returns the active season (public RPC).
func (s *SeasonService) GetCurrentSeason(ctx context.Context, _ *connect.Request[monarchv1.GetCurrentSeasonRequest]) (*connect.Response[monarchv1.GetCurrentSeasonResponse], error) {
	season, err := CurrentSeason(ctx, s.d.Queries, s.d.Now())
	if err != nil {
		s.d.Log.Error("get current season", "err", err)
		return nil, apperr.New(connect.CodeInternal, apperr.MsgInternal)
	}
	return connect.NewResponse(&monarchv1.GetCurrentSeasonResponse{Season: &monarchv1.Season{
		Id: season.ID, StartsAt: timestamppb.New(season.StartsAt.Time), EndsAt: timestamppb.New(season.EndsAt.Time),
	}}), nil
}

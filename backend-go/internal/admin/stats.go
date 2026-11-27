package admin

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/redis/go-redis/v9"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/matchmaking"
	"monarch/backend/internal/points"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

const (
	maxSeriesDays     = 366
	defaultSeriesDays = 30
)

// StatsDeps are the dependencies of StatsService and StatsWorker.
type StatsDeps struct {
	Queries *store.Queries
	Redis   *redis.Client
	Queue   *matchmaking.Queue
	Now     func() time.Time
	Log     *slog.Logger
}

// Live reads the numbers shown live on the dashboard.
func Live(ctx context.Context, d StatsDeps) (*monarchv1.AdminStats, error) {
	online, err := realtime.CountOnline(ctx, d.Redis)
	if err != nil {
		return nil, err
	}
	active, err := d.Queries.CountActiveGames(ctx)
	if err != nil {
		return nil, fmt.Errorf("count active games: %w", err)
	}
	pools, err := d.Queue.Pools(ctx)
	if err != nil {
		return nil, fmt.Errorf("queue pools: %w", err)
	}
	queued := 0
	for _, p := range pools {
		n, err := d.Queue.Size(ctx, p)
		if err != nil {
			return nil, fmt.Errorf("queue size: %w", err)
		}
		queued += n
	}
	return &monarchv1.AdminStats{OnlineUsers: uint32(online), ActiveGames: uint32(active), QueueLength: uint32(queued)}, nil
}

// StatsService implements monarchv1connect.AdminStatsServiceHandler.
type StatsService struct {
	monarchv1connect.UnimplementedAdminStatsServiceHandler // forward compatibility
	d                                                      StatsDeps
}

var _ monarchv1connect.AdminStatsServiceHandler = (*StatsService)(nil)

// NewStatsService returns a StatsService; nil Now/Log get defaults.
func NewStatsService(d StatsDeps) *StatsService {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &StatsService{d: d}
}

func (s *StatsService) internal(what string, err error) error {
	s.d.Log.Error("admin stats service", "op", what, "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

// GetDashboard returns the live numbers.
func (s *StatsService) GetDashboard(ctx context.Context, _ *connect.Request[monarchv1.GetDashboardRequest]) (*connect.Response[monarchv1.GetDashboardResponse], error) {
	st, err := Live(ctx, s.d)
	if err != nil {
		return nil, s.internal("live", err)
	}
	return connect.NewResponse(&monarchv1.GetDashboardResponse{
		OnlineUsers: st.OnlineUsers, ActiveGames: st.ActiveGames, QueueLength: st.QueueLength,
	}), nil
}

// GetTimeSeries returns one point per Vietnam-time day, empty days as 0.
func (s *StatsService) GetTimeSeries(ctx context.Context, req *connect.Request[monarchv1.GetTimeSeriesRequest]) (*connect.Response[monarchv1.GetTimeSeriesResponse], error) {
	m := req.Msg
	today := points.DayStartVN(s.d.Now())
	to := today
	if m.To != nil {
		to = points.DayStartVN(m.To.AsTime())
	}
	from := to.AddDate(0, 0, -(defaultSeriesDays - 1))
	if m.From != nil {
		from = points.DayStartVN(m.From.AsTime())
	}
	if m.From != nil && m.To != nil && m.To.AsTime().Before(m.From.AsTime()) || to.Before(from) {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgStatsRange)
	}
	// Days are 24 h apart in Vietnam (no DST), so the day count is exact.
	days := int(to.Sub(from)/(24*time.Hour)) + 1
	if days > maxSeriesDays {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgStatsRange)
	}
	fromTs := pgtype.Timestamptz{Time: from, Valid: true}
	toTs := pgtype.Timestamptz{Time: to.AddDate(0, 0, 1), Valid: true}

	type row struct {
		day pgtype.Date
		v   int64
	}
	var rows []row
	switch m.Metric {
	case monarchv1.StatsMetric_STATS_METRIC_SIGNUPS:
		rs, err := s.d.Queries.StatsSignupsByDay(ctx, store.StatsSignupsByDayParams{FromTs: fromTs, ToTs: toTs})
		if err != nil {
			return nil, s.internal("signups", err)
		}
		for _, r := range rs {
			rows = append(rows, row{r.Day, r.Value})
		}
	case monarchv1.StatsMetric_STATS_METRIC_GAMES:
		rs, err := s.d.Queries.StatsGamesByDay(ctx, store.StatsGamesByDayParams{FromTs: fromTs, ToTs: toTs})
		if err != nil {
			return nil, s.internal("games", err)
		}
		for _, r := range rs {
			rows = append(rows, row{r.Day, r.Value})
		}
	case monarchv1.StatsMetric_STATS_METRIC_POINTS_ISSUED:
		rs, err := s.d.Queries.StatsPointsIssuedByDay(ctx, store.StatsPointsIssuedByDayParams{FromTs: fromTs, ToTs: toTs})
		if err != nil {
			return nil, s.internal("points issued", err)
		}
		for _, r := range rs {
			rows = append(rows, row{r.Day, r.Value})
		}
	case monarchv1.StatsMetric_STATS_METRIC_POINTS_SPENT:
		rs, err := s.d.Queries.StatsPointsSpentByDay(ctx, store.StatsPointsSpentByDayParams{FromTs: fromTs, ToTs: toTs})
		if err != nil {
			return nil, s.internal("points spent", err)
		}
		for _, r := range rs {
			rows = append(rows, row{r.Day, r.Value})
		}
	default:
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}

	byDay := make(map[string]int64, len(rows))
	for _, r := range rows {
		byDay[r.day.Time.Format(time.DateOnly)] += r.v
	}
	out := make([]*monarchv1.TimePoint, 0, days)
	for i := 0; i < days; i++ {
		d := from.AddDate(0, 0, i)
		// The key is the Vietnam calendar date of the day start.
		key := d.In(vnLoc).Format(time.DateOnly)
		out = append(out, &monarchv1.TimePoint{Day: timestamppb.New(d), Value: byDay[key]})
	}
	return connect.NewResponse(&monarchv1.GetTimeSeriesResponse{Points: out}), nil
}

var vnLoc = func() *time.Location {
	l, err := time.LoadLocation("Asia/Ho_Chi_Minh")
	if err != nil {
		return time.FixedZone("ICT", 7*3600)
	}
	return l
}()

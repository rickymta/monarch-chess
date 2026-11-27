package matchmaking

import (
	"context"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// Deps are the Service dependencies.
type Deps struct {
	Pool     *pgxpool.Pool
	Queries  *store.Queries
	Queue    *Queue
	Bus      *realtime.Bus
	Settings *settings.Store
	Now      func() time.Time
	Log      *slog.Logger
}

// Service implements monarchv1connect.MatchmakingServiceHandler.
type Service struct{ d Deps }

var _ monarchv1connect.MatchmakingServiceHandler = (*Service)(nil)

// NewService returns a Service; nil Now and Log get defaults.
func NewService(d Deps) *Service {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{d: d}
}

func (s *Service) internal(err error) error {
	s.d.Log.Error("matchmaking service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func caller(ctx context.Context) (uuid.UUID, error) {
	p, ok := principal.From(ctx)
	if !ok {
		return uuid.Nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	return p.UserID, nil
}

func tcProto(tc settings.TimeControl) *monarchv1.TimeControl {
	return &monarchv1.TimeControl{InitialSeconds: tc.InitialSeconds, IncrementSeconds: tc.IncrementSeconds}
}

func waited(e Entry, now time.Time) uint32 {
	if d := now.Sub(e.JoinedAt); d > 0 {
		return uint32(d / time.Second)
	}
	return 0
}

// JoinQueue enters the caller into the pool of the requested time control,
// leaving any other queue. Re-joining the same pool keeps the wait time.
func (s *Service) JoinQueue(ctx context.Context, req *connect.Request[monarchv1.JoinQueueRequest]) (*connect.Response[monarchv1.JoinQueueResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	if snap.Maintenance {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgMaintenance)
	}
	initial, inc := req.Msg.GetTimeControl().GetInitialSeconds(), req.Msg.GetTimeControl().GetIncrementSeconds()
	tc := settings.TimeControl{InitialSeconds: initial, IncrementSeconds: inc}
	category, ok := rating.CategoryOf(initial, inc)
	if (initial == 0 && inc == 0) || !ok || !snap.Allows(tc) {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgBadTimeControl)
	}
	pool := Pool{TC: tc, Rated: req.Msg.Rated}

	// Hold the user row lock (as CreateRoom/JoinRoom do) while joining, so a
	// concurrent room commit and its queue Leave always run after this Join.
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	u, err := q.LockUserRow(ctx, pgtype.UUID{Bytes: me, Valid: true})
	if err != nil {
		return nil, s.internal(err)
	}
	if u.DeletedAt.Valid { // deleted after authentication
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	if u.CurrentGameID.Valid {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgHasActiveGame)
	}
	elo := rating.Initial
	rows, err := q.ListUserRatings(ctx, u.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	for _, r := range rows {
		if r.Category == string(category) {
			elo = int(r.Rating)
		}
	}
	entry, err := s.d.Queue.Join(ctx, me, pool, elo, s.d.Now())
	if err != nil {
		return nil, s.internal(err)
	}
	if err := tx.Commit(context.WithoutCancel(ctx)); err != nil {
		// The entry may exist without the commit; undo best-effort.
		_, _ = s.d.Queue.Leave(context.WithoutCancel(ctx), me)
		return nil, s.internal(err)
	}
	size, err := s.d.Queue.Size(ctx, pool)
	if err != nil {
		s.d.Log.Error("queue size", "err", err)
	}
	s.publish(ctx, me, &monarchv1.QueueStatus{
		InQueue: true, WaitedSeconds: waited(entry, s.d.Now()), PlayersInPool: uint32(size),
		TimeControl: tcProto(tc), Rated: pool.Rated,
	})
	return connect.NewResponse(&monarchv1.JoinQueueResponse{}), nil
}

// LeaveQueue removes the caller from the queue; it is idempotent.
func (s *Service) LeaveQueue(ctx context.Context, _ *connect.Request[monarchv1.LeaveQueueRequest]) (*connect.Response[monarchv1.LeaveQueueResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	left, err := s.d.Queue.Leave(ctx, me)
	if err != nil {
		return nil, s.internal(err)
	}
	if left {
		s.publish(ctx, me, &monarchv1.QueueStatus{InQueue: false})
	}
	return connect.NewResponse(&monarchv1.LeaveQueueResponse{}), nil
}

// GetQueueStatus reports where the caller waits and for how long.
func (s *Service) GetQueueStatus(ctx context.Context, _ *connect.Request[monarchv1.GetQueueStatusRequest]) (*connect.Response[monarchv1.GetQueueStatusResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	pool, e, ok, err := s.d.Queue.Get(ctx, me)
	if err != nil {
		return nil, s.internal(err)
	}
	if !ok {
		return connect.NewResponse(&monarchv1.GetQueueStatusResponse{}), nil
	}
	size, err := s.d.Queue.Size(ctx, pool)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.GetQueueStatusResponse{
		InQueue: true, TimeControl: tcProto(pool.TC), Rated: pool.Rated,
		WaitedSeconds: waited(e, s.d.Now()), PlayersInPool: uint32(size),
	}), nil
}

// publish sends a QueueStatus to the user's topic; failures are logged only.
func (s *Service) publish(ctx context.Context, id uuid.UUID, qs *monarchv1.QueueStatus) {
	publishStatus(ctx, s.d.Bus, s.d.Log, id, qs)
}

func publishStatus(ctx context.Context, bus *realtime.Bus, log *slog.Logger, id uuid.UUID, qs *monarchv1.QueueStatus) {
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_QueueStatus{QueueStatus: qs}}
	if err := bus.Publish(context.WithoutCancel(ctx), realtime.UserTopic(id), ev); err != nil {
		log.Error("publish QueueStatus", "err", err, "user", id)
	}
}

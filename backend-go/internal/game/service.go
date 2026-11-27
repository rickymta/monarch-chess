// Package game serves private rooms and game lookups.
package game

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chessrules"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

// QueueLeaver removes a user from the matchmaking queue. game cannot import
// matchmaking (matchmaking imports game), so it depends on this interface.
type QueueLeaver interface {
	Leave(ctx context.Context, userID uuid.UUID) (bool, error)
}

// Deps are the Service dependencies.
type Deps struct {
	Pool     *pgxpool.Pool
	Queries  *store.Queries
	Bus      *realtime.Bus
	Redis    *redis.Client
	Settings *settings.Store
	// Queue is optional (nil skips leaving the queue).
	Queue QueueLeaver
	Now   func() time.Time
	Log   *slog.Logger
}

// Service implements monarchv1connect.GameServiceHandler. RPCs that are not
// implemented yet (ReportPlayer, ...) answer
// Unimplemented through the embedded handler.
type Service struct {
	monarchv1connect.UnimplementedGameServiceHandler
	d Deps
}

var _ monarchv1connect.GameServiceHandler = (*Service)(nil)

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
	s.d.Log.Error("game service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

// commit commits tx on a context detached from the request, so a client that
// cancels mid-commit cannot leave a persisted change unpublished.
func commit(ctx context.Context, tx pgx.Tx) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return tx.Commit(ctx)
}

// leaveQueue drops the user from matchmaking after they entered a game. A
// failure is logged only: the game change already committed.
func (s *Service) leaveQueue(ctx context.Context, id uuid.UUID) {
	if s.d.Queue == nil {
		return
	}
	bg := context.WithoutCancel(ctx)
	left, err := s.d.Queue.Leave(bg, id)
	if err != nil {
		s.d.Log.Error("leave queue", "err", err, "user", id)
		return
	}
	if left { // tell the client's other tabs that the search is over
		ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_QueueStatus{QueueStatus: &monarchv1.QueueStatus{InQueue: false}}}
		if err := s.d.Bus.Publish(bg, realtime.UserTopic(id), ev); err != nil {
			s.d.Log.Error("publish QueueStatus", "err", err, "user", id)
		}
	}
}

func caller(ctx context.Context) (uuid.UUID, error) {
	p, ok := principal.From(ctx)
	if !ok {
		return uuid.Nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	return p.UserID, nil
}

// TopicLookup subscribes a new connection to the topic of the user's current game.
type TopicLookup struct{ Queries *store.Queries }

var _ realtime.TopicLookup = TopicLookup{}

// UserTopics implements realtime.TopicLookup.
func (l TopicLookup) UserTopics(ctx context.Context, userID uuid.UUID) ([]string, error) {
	id, err := l.Queries.GetUserCurrentGame(ctx, pg(userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !id.Valid {
		return nil, nil
	}
	return []string{realtime.GameTopic(uuid.UUID(id.Bytes))}, nil
}

// loadPlayers fetches the seated users of g, reusing cache entries.
func (s *Service) loadPlayers(ctx context.Context, q *store.Queries, g store.Game, cache map[uuid.UUID]*store.User) (white, black *store.User, err error) {
	fetch := func(id pgtype.UUID) (*store.User, error) {
		if !id.Valid {
			return nil, nil
		}
		uid := uuid.UUID(id.Bytes)
		if u, ok := cache[uid]; ok {
			return u, nil
		}
		u, err := q.GetUserByID(ctx, id)
		if err != nil {
			return nil, err
		}
		cache[uid] = &u
		return &u, nil
	}
	if white, err = fetch(g.WhiteID); err != nil {
		return nil, nil, err
	}
	black, err = fetch(g.BlackID)
	return white, black, err
}

// GetGame returns one game with all its moves.
func (s *Service) GetGame(ctx context.Context, req *connect.Request[monarchv1.GetGameRequest]) (*connect.Response[monarchv1.GetGameResponse], error) {
	me := viewer(ctx) // public: guests may watch
	id, err := uuid.Parse(req.Msg.GameId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	// One REPEATABLE READ snapshot so the game row, its moves and the players
	// stay consistent while moves are written concurrently.
	tx, err := s.d.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	g, err := q.GetGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	// A waiting room is visible to its players only.
	if g.Status == "waiting" && (me == uuid.Nil || uuid.UUID(g.WhiteID.Bytes) != me && uuid.UUID(g.BlackID.Bytes) != me) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	moves, err := q.ListGameMoves(ctx, g.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	white, black, err := s.loadPlayers(ctx, q, g, map[uuid.UUID]*store.User{})
	if err != nil {
		return nil, s.internal(err)
	}
	outs, err := loadOutcomes(ctx, q, []store.Game{g}, me)
	if err != nil {
		return nil, s.internal(err)
	}
	pgame := toProto(g, white, black, moves, me)
	pgame.Outcome = outs[uuid.UUID(g.ID.Bytes)]
	return connect.NewResponse(&monarchv1.GetGameResponse{
		Game:       pgame,
		ServerTime: timestamppb.New(s.d.Now()),
	}), nil
}

const (
	defaultPageSize = 20
	maxPageSize     = 50
)

// ListMyGames lists the caller's games, newest first, without moves.
func (s *Service) ListMyGames(ctx context.Context, req *connect.Request[monarchv1.ListMyGamesRequest]) (*connect.Response[monarchv1.ListMyGamesResponse], error) {
	me, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	page, size := req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize()
	if page < 1 {
		page = 1
	}
	page = min(page, 1<<20) // keeps the offset inside int32
	if size < 1 {
		size = defaultPageSize
	}
	if size > maxPageSize {
		size = maxPageSize
	}
	var status pgtype.Text
	if st, ok := statusString(req.Msg.Status); ok {
		status = pgtype.Text{String: st, Valid: true}
	}
	rows, err := s.d.Queries.ListUserGames(ctx, store.ListUserGamesParams{
		UserID: pg(me), Status: status, PageLimit: int32(size), PageOffset: int32((page - 1) * size),
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := s.d.Queries.CountUserGames(ctx, store.CountUserGamesParams{UserID: pg(me), Status: status})
	if err != nil {
		return nil, s.internal(err)
	}
	outs, err := loadOutcomes(ctx, s.d.Queries, rows, me)
	if err != nil {
		return nil, s.internal(err)
	}
	cache := map[uuid.UUID]*store.User{}
	out := make([]*monarchv1.Game, 0, len(rows))
	for _, g := range rows {
		white, black, err := s.loadPlayers(ctx, s.d.Queries, g, cache)
		if err != nil {
			return nil, s.internal(err)
		}
		pgame := toProto(g, white, black, nil, me)
		pgame.Outcome = outs[uuid.UUID(g.ID.Bytes)]
		out = append(out, pgame)
	}
	return connect.NewResponse(&monarchv1.ListMyGamesResponse{
		Games: out,
		Page:  &monarchv1.PageInfo{Page: page, PageSize: size, Total: uint32(total)},
	}), nil
}

// replayMoves loads the stored moves of a game and rebuilds its board.
func (s *Service) replayMoves(ctx context.Context, q *store.Queries, gameID pgtype.UUID) (*chessrules.Board, []store.GameMove, error) {
	moves, err := q.ListGameMoves(ctx, gameID)
	if err != nil {
		return nil, nil, err
	}
	ucis := make([]string, len(moves))
	for i, m := range moves {
		ucis[i] = m.Uci
	}
	board, err := chessrules.Replay(ucis)
	if err != nil {
		return nil, nil, err
	}
	return board, moves, nil
}

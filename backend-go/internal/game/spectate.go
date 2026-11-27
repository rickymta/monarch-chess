package game

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

// viewer is the optional caller of a public RPC (uuid.Nil for a guest).
func viewer(ctx context.Context) uuid.UUID {
	if p, ok := principal.From(ctx); ok {
		return p.UserID
	}
	return uuid.Nil
}

// ListLiveGames lists matchmade games in progress, newest first, without
// moves. Private rooms are never listed.
func (s *Service) ListLiveGames(ctx context.Context, req *connect.Request[monarchv1.ListLiveGamesRequest]) (*connect.Response[monarchv1.ListLiveGamesResponse], error) {
	page, size := req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize()
	if page < 1 {
		page = 1
	}
	page = min(page, 1<<20) // keeps the offset inside int32
	if size < 1 {
		size = defaultPageSize
	}
	size = min(size, maxPageSize)
	rows, err := s.d.Queries.ListLiveGames(ctx, store.ListLiveGamesParams{
		PageLimit: int32(size), PageOffset: int32((page - 1) * size),
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := s.d.Queries.CountLiveGames(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	// One query for every seated user instead of two per game.
	var ids []pgtype.UUID
	seen := map[pgtype.UUID]bool{}
	for _, g := range rows {
		for _, id := range []pgtype.UUID{g.WhiteID, g.BlackID} {
			if id.Valid && !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	users := map[uuid.UUID]*store.User{}
	if len(ids) > 0 {
		list, err := s.d.Queries.ListUsersByIDs(ctx, ids)
		if err != nil {
			return nil, s.internal(err)
		}
		for i := range list {
			users[uuid.UUID(list[i].ID.Bytes)] = &list[i]
		}
	}
	me := viewer(ctx)
	out := make([]*monarchv1.Game, 0, len(rows))
	for _, g := range rows {
		out = append(out, toProto(g, users[uuid.UUID(g.WhiteID.Bytes)], users[uuid.UUID(g.BlackID.Bytes)], nil, me))
	}
	return connect.NewResponse(&monarchv1.ListLiveGamesResponse{
		Games: out,
		Page:  &monarchv1.PageInfo{Page: page, PageSize: size, Total: uint32(total)},
	}), nil
}

// WatchGame subscribes one WebSocket connection to a live game. The hub
// applies it asynchronously and only for the connection's own owner.
func (s *Service) WatchGame(ctx context.Context, req *connect.Request[monarchv1.WatchGameRequest]) (*connect.Response[monarchv1.WatchGameResponse], error) {
	connID, err := uuid.Parse(req.Msg.ConnectionId)
	if err != nil {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	id, err := uuid.Parse(req.Msg.GameId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	g, err := s.d.Queries.GetGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	switch g.Status {
	case "waiting":
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	case "active":
	default:
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	}
	if err := s.d.Bus.WatchConn(ctx, connID, viewer(ctx), realtime.GameTopic(id)); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.WatchGameResponse{}), nil
}

// UnwatchGame drops the spectator subscription. It succeeds for any game,
// finished ones included.
func (s *Service) UnwatchGame(ctx context.Context, req *connect.Request[monarchv1.UnwatchGameRequest]) (*connect.Response[monarchv1.UnwatchGameResponse], error) {
	connID, err := uuid.Parse(req.Msg.ConnectionId)
	if err != nil {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	id, err := uuid.Parse(req.Msg.GameId)
	if err != nil {
		return connect.NewResponse(&monarchv1.UnwatchGameResponse{}), nil
	}
	if err := s.d.Bus.UnwatchConn(ctx, connID, viewer(ctx), realtime.GameTopic(id)); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.UnwatchGameResponse{}), nil
}

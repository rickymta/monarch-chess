package game

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/store"
)

// AdminService implements monarchv1connect.AdminGameServiceHandler on top of
// the player-facing Service (same dependencies). Authorisation is enforced by
// the admin interceptor before a handler runs.
type AdminService struct {
	monarchv1connect.UnimplementedAdminGameServiceHandler // AnnulGame: later task
	s                                                     *Service
}

var _ monarchv1connect.AdminGameServiceHandler = (*AdminService)(nil)

// NewAdminService returns an AdminService sharing s's dependencies.
func NewAdminService(s *Service) *AdminService { return &AdminService{s: s} }

const maxAdminPage = 1 << 20

// pageOf resolves a PageRequest: page 0 is 1, size 0 is the default.
func pageOf(pr *monarchv1.PageRequest) (page, size int32) {
	page, size = 1, defaultPageSize
	if pr != nil {
		if pr.Page > 0 {
			page = int32(min(pr.Page, maxAdminPage))
		}
		if pr.PageSize > 0 {
			size = int32(min(pr.PageSize, maxPageSize))
		}
	}
	return page, size
}

// terminationString is the inverse of the terminations map.
func terminationString(t monarchv1.Termination) (string, bool) {
	for k, v := range terminations {
		if v == t {
			return k, true
		}
	}
	return "", false
}

// validCode reports whether s looks like a room code.
func validCode(s string) bool {
	if len(s) != codeLen {
		return false
	}
	for _, r := range s {
		if !strings.ContainsRune(codeAlphabet, r) {
			return false
		}
	}
	return true
}

func likePattern(q string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(q) + "%"
}

// ListGames lists games newest first, without moves.
func (a *AdminService) ListGames(ctx context.Context, req *connect.Request[monarchv1.ListGamesRequest]) (*connect.Response[monarchv1.ListGamesResponse], error) {
	s, m := a.s, req.Msg
	page, size := pageOf(m.Page)
	var f store.AdminCountGamesParams
	if st, ok := statusString(m.Status); ok {
		f.Status = pgtype.Text{String: st, Valid: true}
	}
	if m.UserId != "" {
		id, err := uuid.Parse(m.UserId)
		if err != nil {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		f.UserID = pg(id)
	}
	f.RatedOnly = m.RatedOnly
	if t, ok := terminationString(m.Termination); ok {
		f.Termination = pgtype.Text{String: t, Valid: true}
	}
	if q := strings.TrimSpace(m.Query); q != "" {
		// A code-shaped query may also be a display name: match either.
		if code := NormalizeCode(q); validCode(code) {
			f.Code = pgtype.Text{String: code, Valid: true}
		}
		f.Pattern = pgtype.Text{String: likePattern(q), Valid: true}
	}
	rows, err := s.d.Queries.AdminListGames(ctx, store.AdminListGamesParams{
		Status: f.Status, UserID: f.UserID, RatedOnly: f.RatedOnly, Termination: f.Termination,
		Code: f.Code, Pattern: f.Pattern, PageLimit: size, PageOffset: (page - 1) * size,
	})
	if err != nil {
		return nil, s.internal(err)
	}
	total, err := s.d.Queries.AdminCountGames(ctx, f)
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
		out = append(out, toProto(g, white, black, nil, uuid.Nil))
	}
	return connect.NewResponse(&monarchv1.ListGamesResponse{
		Games: out, Page: &monarchv1.PageInfo{Page: uint32(page), PageSize: uint32(size), Total: uint32(total)},
	}), nil
}

// loaded is a game with its players and moves read from one snapshot.
type loaded struct {
	g            store.Game
	white, black *store.User
	moves        []store.GameMove
}

func (a *AdminService) load(ctx context.Context, gameID string) (loaded, error) {
	s := a.s
	id, err := uuid.Parse(gameID)
	if err != nil {
		return loaded{}, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	tx, err := s.d.Pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return loaded{}, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	g, err := q.GetGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return loaded{}, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return loaded{}, s.internal(err)
	}
	moves, err := q.ListGameMoves(ctx, g.ID)
	if err != nil {
		return loaded{}, s.internal(err)
	}
	white, black, err := s.loadPlayers(ctx, q, g, map[uuid.UUID]*store.User{})
	if err != nil {
		return loaded{}, s.internal(err)
	}
	return loaded{g: g, white: white, black: black, moves: moves}, nil
}

// GetGame returns a game with all moves, whatever its status.
func (a *AdminService) GetGame(ctx context.Context, req *connect.Request[monarchv1.AdminGameServiceGetGameRequest]) (*connect.Response[monarchv1.AdminGameServiceGetGameResponse], error) {
	l, err := a.load(ctx, req.Msg.GameId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.AdminGameServiceGetGameResponse{
		Game: staffProto(l),
	}), nil
}

// staffProto converts for staff: the room code is always visible.
func staffProto(l loaded) *monarchv1.Game {
	out := toProto(l.g, l.white, l.black, l.moves, uuid.Nil)
	out.Code = l.g.Code.String
	return out
}

// ExportPgn renders the game as PGN.
func (a *AdminService) ExportPgn(ctx context.Context, req *connect.Request[monarchv1.ExportPgnRequest]) (*connect.Response[monarchv1.ExportPgnResponse], error) {
	l, err := a.load(ctx, req.Msg.GameId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.ExportPgnResponse{Pgn: PGN(l.g, l.white, l.black, l.moves)}), nil
}

// AbortGame ends a waiting or active game as aborted.
func (a *AdminService) AbortGame(ctx context.Context, req *connect.Request[monarchv1.AbortGameRequest]) (*connect.Response[monarchv1.AbortGameResponse], error) {
	id, err := uuid.Parse(req.Msg.GameId)
	if err != nil {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	g, err := a.s.AdminAbort(ctx, id, req.Msg.Reason)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.AbortGameResponse{Game: g}), nil
}

type abortAudit struct {
	Status string `json:"status"`
	Ply    int32  `json:"ply"`
}

// AdminAbort aborts a waiting or active game on behalf of staff. It follows
// the player Abort path (endGameTx: clears current_game_id, publishes GameEnded,
// unwatches the topic) and records a game.abort audit entry in the same
// transaction. No rating or points change.
func (s *Service) AdminAbort(ctx context.Context, id uuid.UUID, reason string) (*monarchv1.Game, error) {
	snap, err := s.d.Settings.Get(ctx) // before Begin: no settings read under a row lock
	if err != nil {
		return nil, s.internal(err)
	}
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := store.New(tx)
	g, err := q.LockGameByID(ctx, pg(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if g.Status != "waiting" && g.Status != "active" {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgGameNotActive)
	}
	_, moves, err := s.replayMoves(ctx, q, g.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	if err := audit.Record(ctx, q, s.d.Now(), audit.Entry{
		Action: audit.ActionGameAbort, TargetType: audit.TargetGame, TargetID: id.String(),
		Before: abortAudit{Status: g.Status, Ply: g.Ply}, After: abortAudit{Status: "aborted", Ply: g.Ply}, Reason: reason,
	}); err != nil {
		return nil, s.internal(err)
	}
	out, err := s.endGameTx(ctx, tx, q, g, outcome{Status: "aborted", Termination: "aborted"}, snap, moves, uuid.Nil)
	if err != nil {
		return nil, err
	}
	out.Code = g.Code.String
	return out, nil
}

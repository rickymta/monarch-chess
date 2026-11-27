package report

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/chat"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/store"
)

// Deps are the Service dependencies.
type Deps struct {
	Queries *store.Queries
	Now     func() time.Time
	Log     *slog.Logger
}

// Service implements monarchv1connect.ReportServiceHandler.
type Service struct{ d Deps }

var _ monarchv1connect.ReportServiceHandler = (*Service)(nil)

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
	s.d.Log.Error("report service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

var reasonText = map[monarchv1.ReportReason]string{
	monarchv1.ReportReason_REPORT_REASON_CHEATING: "cheating",
	monarchv1.ReportReason_REPORT_REASON_ABUSE:    "abuse",
	monarchv1.ReportReason_REPORT_REASON_STALLING: "stalling",
	monarchv1.ReportReason_REPORT_REASON_OTHER:    "other",
}

// ReportPlayer files an open report against another player, optionally tied
// to a game. One open report per (reporter, target, game).
func (s *Service) ReportPlayer(ctx context.Context, req *connect.Request[monarchv1.ReportPlayerRequest]) (*connect.Response[monarchv1.ReportPlayerResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	m := req.Msg
	target, err := uuid.Parse(m.GetUserId())
	if err != nil {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	reason, ok := reasonText[m.GetReason()]
	if !ok {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	if target == p.UserID {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgCannotReportSelf)
	}
	exists, err := s.d.Queries.UserExists(ctx, pgtype.UUID{Bytes: target, Valid: true})
	if err != nil {
		return nil, s.internal(err)
	}
	if !exists {
		return nil, apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound)
	}
	var gameID pgtype.UUID
	if m.GetGameId() != "" {
		g, err := uuid.Parse(m.GetGameId())
		if err != nil {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		game, err := s.d.Queries.GetGameByID(ctx, pgtype.UUID{Bytes: g, Valid: true})
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
			}
			return nil, s.internal(err)
		}
		if !isPlayer(game, target) {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgNotInGame)
		}
		gameID = pgtype.UUID{Bytes: g, Valid: true}
	}
	var chatID pgtype.UUID
	var chatBody pgtype.Text
	if m.GetChatMessageId() != "" {
		cid, err := uuid.Parse(m.GetChatMessageId())
		if err != nil {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		msg, err := s.d.Queries.GetChatMessage(ctx, pgtype.UUID{Bytes: cid, Valid: true})
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && msg.DeletedAt.Valid) {
			return nil, apperr.New(connect.CodeNotFound, apperr.MsgChatMessageNotFound)
		}
		if err != nil {
			return nil, s.internal(err)
		}
		if msg.UserID.Bytes != target {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgChatReportTarget)
		}
		// The reporter must be able to read the channel the message is in.
		if err := chat.CanRead(ctx, s.d.Queries, msg.Channel, p.UserID); err != nil {
			var ce *connect.Error
			if errors.As(err, &ce) {
				return nil, err
			}
			return nil, s.internal(err)
		}
		// A game message ties the report to that game (and must agree with an
		// explicit game_id); a lobby message cannot carry a game.
		if cg, isGame := chat.GameOf(msg.Channel); isGame {
			if gameID.Valid && gameID.Bytes != cg {
				return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
			}
			gameID = pgtype.UUID{Bytes: cg, Valid: true}
		} else if gameID.Valid {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
		}
		chatID = msg.ID
		chatBody = pgtype.Text{String: msg.Body, Valid: true}
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, s.internal(err)
	}
	got, err := s.d.Queries.CreateReport(ctx, store.CreateReportParams{
		ID:         pgtype.UUID{Bytes: id, Valid: true},
		ReporterID: pgtype.UUID{Bytes: p.UserID, Valid: true},
		TargetID:   pgtype.UUID{Bytes: target, Valid: true},
		GameID:     gameID,
		Reason:     reason,
		Details:    m.GetDetails(),
		CreatedAt:  pgtype.Timestamptz{Time: s.d.Now().UTC(), Valid: true},

		ChatMessageID: chatID, ChatBody: chatBody,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeAlreadyExists, apperr.MsgAlreadyReported)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.ReportPlayerResponse{ReportId: uuid.UUID(got.Bytes).String()}), nil
}

func isPlayer(g store.Game, u uuid.UUID) bool {
	return (g.WhiteID.Valid && g.WhiteID.Bytes == u) || (g.BlackID.Valid && g.BlackID.Bytes == u)
}

package realtime

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
)

// Service implements RealtimeService.
type Service struct {
	monarchv1connect.UnimplementedRealtimeServiceHandler
	tickets *Tickets
}

// NewService returns the RealtimeService handler.
func NewService(t *Tickets) *Service { return &Service{tickets: t} }

// IssueTicket returns a single-use ticket for opening /ws; it is public.
func (s *Service) IssueTicket(ctx context.Context, _ *connect.Request[monarchv1.IssueTicketRequest]) (*connect.Response[monarchv1.IssueTicketResponse], error) {
	// Without a principal the ticket is a guest ticket (nil ids): the socket
	// only receives the system topic and spectated games.
	var userID, sessionID uuid.UUID
	scope := principal.ScopePlayer
	if p, ok := principal.From(ctx); ok {
		userID, sessionID, scope = p.UserID, p.SessionID, p.Scope
	}
	raw, exp, err := s.tickets.Issue(ctx, userID, sessionID, scope)
	if err != nil {
		slog.Error("realtime: issue ticket", "err", err)
		return nil, apperr.New(connect.CodeInternal, apperr.MsgInternal)
	}
	return connect.NewResponse(&monarchv1.IssueTicketResponse{Ticket: raw, ExpiresAt: timestamppb.New(exp)}), nil
}

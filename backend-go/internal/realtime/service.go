package realtime

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"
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

// IssueTicket returns a single-use ticket for opening /ws.
func (s *Service) IssueTicket(ctx context.Context, _ *connect.Request[monarchv1.IssueTicketRequest]) (*connect.Response[monarchv1.IssueTicketResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	raw, exp, err := s.tickets.Issue(ctx, p.UserID, p.SessionID)
	if err != nil {
		slog.Error("realtime: issue ticket", "err", err)
		return nil, apperr.New(connect.CodeInternal, apperr.MsgInternal)
	}
	return connect.NewResponse(&monarchv1.IssueTicketResponse{Ticket: raw, ExpiresAt: timestamppb.New(exp)}), nil
}

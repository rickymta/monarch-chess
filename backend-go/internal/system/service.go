package system

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/settings"
)

// Service implements the public SystemService.
type Service struct {
	store *settings.Store
	log   *slog.Logger
}

// NewService returns a Service reading from store.
func NewService(store *settings.Store, log *slog.Logger) *Service {
	return &Service{store: store, log: log}
}

// GetSystemStatus returns the maintenance flag and banner; no login needed.
func (s *Service) GetSystemStatus(ctx context.Context, _ *connect.Request[monarchv1.GetSystemStatusRequest]) (*connect.Response[monarchv1.GetSystemStatusResponse], error) {
	snap, err := s.store.Get(ctx)
	if err != nil {
		s.log.Error("system status", "err", err)
		return nil, apperr.New(connect.CodeInternal, apperr.MsgInternal)
	}
	return connect.NewResponse(&monarchv1.GetSystemStatusResponse{
		Maintenance: snap.Maintenance, MaintenanceMessage: snap.MaintenanceMessage, Banner: snap.Banner,
	}), nil
}

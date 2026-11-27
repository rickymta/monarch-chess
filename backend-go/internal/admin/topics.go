package admin

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

// StaffTopics gives the admin app's sockets the admin topic (staff only) and
// the web app's sockets the inner topics only: the two never mix.
type StaffTopics struct {
	Inner   realtime.TopicLookup
	Queries *store.Queries
}

var _ realtime.TopicLookup = StaffTopics{}

// UserTopics implements realtime.TopicLookup.
func (s StaffTopics) UserTopics(ctx context.Context, userID uuid.UUID, scope principal.Scope) ([]string, error) {
	if scope != principal.ScopeAdmin {
		if s.Inner == nil {
			return nil, nil
		}
		return s.Inner.UserTopics(ctx, userID, scope)
	}
	u, err := s.Queries.GetUserByID(ctx, pgtype.UUID{Bytes: userID, Valid: true})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if u.Role == "moderator" || u.Role == "admin" {
		return []string{realtime.AdminTopic}, nil
	}
	return nil, nil
}

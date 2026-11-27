package admin

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

// StaffTopics adds the admin topic to the topics of moderators and admins.
type StaffTopics struct {
	Inner   realtime.TopicLookup
	Queries *store.Queries
}

var _ realtime.TopicLookup = StaffTopics{}

// UserTopics implements realtime.TopicLookup.
func (s StaffTopics) UserTopics(ctx context.Context, userID uuid.UUID) ([]string, error) {
	var topics []string
	if s.Inner != nil {
		t, err := s.Inner.UserTopics(ctx, userID)
		if err != nil {
			return nil, err
		}
		topics = t
	}
	u, err := s.Queries.GetUserByID(ctx, pgtype.UUID{Bytes: userID, Valid: true})
	if errors.Is(err, pgx.ErrNoRows) {
		return topics, nil
	}
	if err != nil {
		return nil, err
	}
	if u.Role == "moderator" || u.Role == "admin" {
		topics = append(topics, realtime.AdminTopic)
	}
	return topics, nil
}

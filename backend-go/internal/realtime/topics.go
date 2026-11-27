package realtime

import (
	"context"

	"github.com/google/uuid"

	"monarch/backend/internal/principal"
)

// MaxWatchedPerConn caps the games one connection can follow as a spectator.
const MaxWatchedPerConn = 3

// MaxChatPerConn caps the chat channels one connection can follow. Chat
// topics have their own cap so they never take a spectator slot.
const MaxChatPerConn = 2

// watchTopicPrefix and chatTopicPrefix are the only prefixes a connection
// may watch.
const (
	watchTopicPrefix = "game:"
	chatTopicPrefix  = "chat:"
)

// ChatTopic is the topic of one chat channel ("global" or "game:<id>").
func ChatTopic(channel string) string { return chatTopicPrefix + channel }

// SystemTopic carries events for every connected client.
const SystemTopic = "system"

// AdminTopic carries live console numbers; only moderators and admins join it.
const AdminTopic = "admin"

const (
	eventChannelPrefix = "rt:ev:"
	ctlChannel         = "rt:ctl"
	seqKeyPrefix       = "rt:seq:"
	presenceKeyPrefix  = "presence:"
	ticketKeyPrefix    = "ws:ticket:"
)

// UserTopic is the private topic of one user.
func UserTopic(id uuid.UUID) string { return "user:" + id.String() }

// GameTopic is the topic of one game.
func GameTopic(id uuid.UUID) string { return "game:" + id.String() }

func eventChannel(topic string) string { return eventChannelPrefix + topic }

func seqKey(topic string) string { return seqKeyPrefix + topic }

func presenceKey(id uuid.UUID) string { return presenceKeyPrefix + id.String() }

// ctlMessage is the JSON payload on the control channel.
type ctlMessage struct {
	Kind      string `json:"kind"`
	UserID    string `json:"user_id,omitempty"`
	SessionID string `json:"session_id,omitempty"`
	Topic     string `json:"topic,omitempty"`
	ConnID    string `json:"conn_id,omitempty"`
	// KeepUserIDs are users whose connections keep the topic on unwatch_topic.
	KeepUserIDs []string `json:"keep_user_ids,omitempty"`
}

const (
	ctlDisconnectUser    = "disconnect_user"
	ctlDisconnectSession = "disconnect_session"
	ctlJoinTopic         = "join_topic"
	ctlLeaveTopic        = "leave_topic"
	ctlWatchConn         = "watch_conn"
	ctlUnwatchConn       = "unwatch_conn"
	ctlUnwatchTopic      = "unwatch_topic"
)

// TopicLookup returns the extra topics a user is subscribed to when a
// connection opens (for example the games they are playing).
type TopicLookup interface {
	UserTopics(ctx context.Context, userID uuid.UUID, scope principal.Scope) ([]string, error)
}

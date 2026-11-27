package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	monarchv1 "monarch/backend/gen/monarch/v1"
)

// Bus publishes events to every instance through Redis pub/sub.
type Bus struct{ rdb *redis.Client }

// NewBus returns a Bus on rdb.
func NewBus(rdb *redis.Client) *Bus { return &Bus{rdb: rdb} }

// seqTTL is how long an idle topic keeps its sequence counter.
const seqTTL = 24 * time.Hour

// publishScript increments the topic sequence and publishes in one atomic
// step, so subscribers see sequence numbers in order and a failed publish
// cannot leave a gap. The published message is "<seq>\n<protojson>".
var publishScript = redis.NewScript(`
local s = redis.call('INCR', KEYS[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('PUBLISH', KEYS[2], s .. '\n' .. ARGV[1])
return s`)

// Publish stamps ev with topic and the next per-topic sequence number and
// fans it out. ev itself is not modified.
func (b *Bus) Publish(ctx context.Context, topic string, ev *monarchv1.ServerEvent) error {
	out := proto.Clone(ev).(*monarchv1.ServerEvent)
	out.Topic = topic
	out.Seq = 0 // assigned by the script
	payload, err := protojson.Marshal(out)
	if err != nil {
		return fmt.Errorf("realtime: encode event: %w", err)
	}
	if err := publishScript.Run(ctx, b.rdb, []string{seqKey(topic), eventChannel(topic)}, string(payload), seqTTL.Milliseconds()).Err(); err != nil {
		return fmt.Errorf("realtime: publish: %w", err)
	}
	return nil
}

// DisconnectUser asks every instance to close the user's connections (4001).
func (b *Bus) DisconnectUser(ctx context.Context, userID uuid.UUID) error {
	payload, err := json.Marshal(ctlMessage{Kind: ctlDisconnectUser, UserID: userID.String()})
	if err != nil {
		return err
	}
	if err := b.rdb.Publish(ctx, ctlChannel, payload).Err(); err != nil {
		return fmt.Errorf("realtime: publish control: %w", err)
	}
	return nil
}

// DisconnectSession asks every instance to close the connections opened with
// tickets of that session (4001).
func (b *Bus) DisconnectSession(ctx context.Context, sessionID uuid.UUID) error {
	payload, err := json.Marshal(ctlMessage{Kind: ctlDisconnectSession, SessionID: sessionID.String()})
	if err != nil {
		return err
	}
	if err := b.rdb.Publish(ctx, ctlChannel, payload).Err(); err != nil {
		return fmt.Errorf("realtime: publish control: %w", err)
	}
	return nil
}

// JoinTopic asks every instance to subscribe all connections of the user to topic.
func (b *Bus) JoinTopic(ctx context.Context, userID uuid.UUID, topic string) error {
	return b.control(ctx, ctlMessage{Kind: ctlJoinTopic, UserID: userID.String(), Topic: topic})
}

// LeaveTopic asks every instance to unsubscribe all connections of the user from topic.
func (b *Bus) LeaveTopic(ctx context.Context, userID uuid.UUID, topic string) error {
	return b.control(ctx, ctlMessage{Kind: ctlLeaveTopic, UserID: userID.String(), Topic: topic})
}

// WatchConn asks every instance to subscribe one connection to a game topic as
// a spectator. The instance holding the connection applies it only when the
// connection belongs to userID (uuid.Nil for a guest connection).
func (b *Bus) WatchConn(ctx context.Context, connID, userID uuid.UUID, topic string) error {
	return b.control(ctx, watchMessage(ctlWatchConn, connID, userID, topic))
}

// UnwatchConn undoes WatchConn. A topic the connection also holds as a player
// stays subscribed.
func (b *Bus) UnwatchConn(ctx context.Context, connID, userID uuid.UUID, topic string) error {
	return b.control(ctx, watchMessage(ctlUnwatchConn, connID, userID, topic))
}

// UnwatchTopic asks every instance to drop topic from the spectator set of all
// connections (a connection that also holds it as a player keeps it until its
// own LeaveTopic). Call it after publishing the topic's last event: the event
// and control channels are both delivered over each hub's single pub/sub
// connection, and Redis keeps publish order per connection, so the hub
// dispatches that last event to its watchers before it applies the unwatch.
func (b *Bus) UnwatchTopic(ctx context.Context, topic string) error {
	return b.control(ctx, ctlMessage{Kind: ctlUnwatchTopic, Topic: topic})
}

// UnwatchTopicExcept is UnwatchTopic for a chat topic that its participants
// keep: connections owned by the users in keep stay subscribed, everyone else
// loses the topic (and the watch slot).
func (b *Bus) UnwatchTopicExcept(ctx context.Context, topic string, keep ...uuid.UUID) error {
	m := ctlMessage{Kind: ctlUnwatchTopic, Topic: topic}
	for _, id := range keep {
		if id != uuid.Nil {
			m.KeepUserIDs = append(m.KeepUserIDs, id.String())
		}
	}
	return b.control(ctx, m)
}

func watchMessage(kind string, connID, userID uuid.UUID, topic string) ctlMessage {
	m := ctlMessage{Kind: kind, ConnID: connID.String(), Topic: topic}
	if userID != uuid.Nil {
		m.UserID = userID.String()
	}
	return m
}

func (b *Bus) control(ctx context.Context, m ctlMessage) error {
	payload, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if err := b.rdb.Publish(ctx, ctlChannel, payload).Err(); err != nil {
		return fmt.Errorf("realtime: publish control: %w", err)
	}
	return nil
}

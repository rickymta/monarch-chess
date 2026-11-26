package realtime

import (
	"context"
	"encoding/json"
	"fmt"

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

// Publish stamps ev with topic and the next per-topic sequence number and
// fans it out. ev itself is not modified.
func (b *Bus) Publish(ctx context.Context, topic string, ev *monarchv1.ServerEvent) error {
	seq, err := b.rdb.Incr(ctx, seqKey(topic)).Result()
	if err != nil {
		return fmt.Errorf("realtime: next seq: %w", err)
	}
	out := proto.Clone(ev).(*monarchv1.ServerEvent)
	out.Topic = topic
	out.Seq = uint64(seq)
	payload, err := protojson.Marshal(out)
	if err != nil {
		return fmt.Errorf("realtime: encode event: %w", err)
	}
	if err := b.rdb.Publish(ctx, eventChannel(topic), payload).Err(); err != nil {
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

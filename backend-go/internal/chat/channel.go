package chat

import (
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/items"
	"monarch/backend/internal/store"
)

// GlobalChannel is the lobby channel; game channels are "game:<uuid>".
const GlobalChannel = "global"

const gameChannelPrefix = "game:"

// AfterGameWindow is how long after a game ends its players may still chat
// (a "gg" after the last move).
const AfterGameWindow = 10 * time.Minute

// channel is a parsed channel name.
type channel struct {
	name   string
	gameID uuid.UUID // zero for global
}

func (c channel) isGame() bool { return c.gameID != uuid.Nil }

// parseChannel accepts "global" and "game:<lowercase canonical uuid>".
func parseChannel(s string) (channel, bool) {
	if s == GlobalChannel {
		return channel{name: s}, true
	}
	rest, ok := strings.CutPrefix(s, gameChannelPrefix)
	if !ok {
		return channel{}, false
	}
	id, err := uuid.Parse(rest)
	if err != nil || id == uuid.Nil || id.String() != rest {
		return channel{}, false
	}
	return channel{name: s, gameID: id}, true
}

func pgUUID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func pgTime(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t.UTC(), Valid: true} }

func tsProto(t pgtype.Timestamptz) *timestamppb.Timestamp {
	if !t.Valid || t.InfinityModifier != pgtype.Finite {
		return nil
	}
	return timestamppb.New(t.Time)
}

// cosmeticDefaults are the is_default catalog items of the chat kinds.
type cosmeticDefaults struct{ frame, plate string }

func loadDefaults(defaults []store.CatalogItem) cosmeticDefaults {
	var d cosmeticDefaults
	for _, it := range defaults {
		switch it.Kind {
		case items.KindChatFrame:
			d.frame = it.ID
		case items.KindNameplate:
			d.plate = it.ID
		}
	}
	return d
}

// of resolves the cosmetics of u: own column, else the kind default, else "".
// A deleted account shows no cosmetics.
func (d cosmeticDefaults) of(u store.User) *monarchv1.PlayerCosmetics {
	if u.DeletedAt.Valid {
		return &monarchv1.PlayerCosmetics{}
	}
	c := &monarchv1.PlayerCosmetics{ChatFrame: d.frame, Nameplate: d.plate}
	if u.LoadoutChatFrame.Valid {
		c.ChatFrame = u.LoadoutChatFrame.String
	}
	if u.LoadoutNameplate.Valid {
		c.Nameplate = u.LoadoutNameplate.String
	}
	return c
}

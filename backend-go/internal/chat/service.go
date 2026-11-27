package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/settings"
	"monarch/backend/internal/store"
)

const (
	defaultHistory = 50
	maxHistory     = 100
)

// vietnamTime is the zone shown in the muted message (UTC+7, no DST).
var vietnamTime = time.FixedZone("ICT", 7*3600)

// Deps are the Service dependencies.
type Deps struct {
	Pool     *pgxpool.Pool
	Queries  *store.Queries
	Bus      *realtime.Bus
	Settings *settings.Store
	Now      func() time.Time
	Log      *slog.Logger
}

func (d *Deps) defaults() {
	if d.Now == nil {
		d.Now = func() time.Time { return time.Now().UTC() }
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
}

// Service implements monarchv1connect.ChatServiceHandler.
type Service struct {
	d Deps

	mu          sync.Mutex
	filterWords []string
	filter      *Filter
}

var _ monarchv1connect.ChatServiceHandler = (*Service)(nil)

// NewService returns a Service; nil Now and Log get defaults.
func NewService(d Deps) *Service {
	d.defaults()
	return &Service{d: d}
}

func (s *Service) internal(err error) error {
	s.d.Log.Error("chat service", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

// viewer is the optional caller of a public RPC (uuid.Nil for a guest).
func viewer(ctx context.Context) uuid.UUID {
	if p, ok := principal.From(ctx); ok {
		return p.UserID
	}
	return uuid.Nil
}

func invalid() error { return apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput) }

func notAllowed() error {
	return apperr.New(connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
}

func isPlayer(g store.Game, u uuid.UUID) bool {
	return u != uuid.Nil && ((g.WhiteID.Valid && g.WhiteID.Bytes == u) || (g.BlackID.Valid && g.BlackID.Bytes == u))
}

// loadGame returns the game of a game channel; a missing game is NotFound.
func loadGame(ctx context.Context, q *store.Queries, ch channel) (store.Game, error) {
	g, err := q.GetGameByID(ctx, pgUUID(ch.gameID))
	if errors.Is(err, pgx.ErrNoRows) {
		return store.Game{}, apperr.New(connect.CodeNotFound, apperr.MsgGameNotFound)
	}
	return g, err
}

// authorizeRead decides whether who (uuid.Nil = guest) may read ch: the lobby
// is open; a game's players always can; anyone else only while it is active.
// Errors other than Connect errors are infrastructure failures.
func authorizeRead(ctx context.Context, q *store.Queries, ch channel, who uuid.UUID) error {
	if !ch.isGame() {
		return nil
	}
	g, err := loadGame(ctx, q, ch)
	if err != nil {
		return err
	}
	if isPlayer(g, who) || g.Status == "active" {
		return nil
	}
	return notAllowed()
}

// authorizeSend decides whether the player who may write to ch right now.
func authorizeSend(ctx context.Context, q *store.Queries, ch channel, who uuid.UUID, now time.Time) error {
	if !ch.isGame() {
		return nil
	}
	g, err := loadGame(ctx, q, ch)
	if err != nil {
		return err
	}
	if !isPlayer(g, who) {
		return notAllowed()
	}
	switch g.Status {
	case "active":
		return nil
	case "finished", "aborted":
		// Chat stays open for a short while after the game for a "gg".
		end := g.UpdatedAt
		if g.EndedAt.Valid {
			end = g.EndedAt
		}
		if end.Valid && !now.After(end.Time.Add(AfterGameWindow)) {
			return nil
		}
	}
	return notAllowed()
}

// GameOf returns the game id of a game channel; ok is false for "global" and
// malformed names.
func GameOf(channelName string) (id uuid.UUID, ok bool) {
	ch, ok := parseChannel(channelName)
	return ch.gameID, ok && ch.isGame()
}

// CanRead reports (as a Connect error) whether who may read the named channel;
// the report service uses it before accepting a chat message report.
func CanRead(ctx context.Context, q *store.Queries, channelName string, who uuid.UUID) error {
	ch, ok := parseChannel(channelName)
	if !ok {
		return invalid()
	}
	return authorizeRead(ctx, q, ch, who)
}

func (s *Service) wrap(err error) error {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return err
	}
	return s.internal(err)
}

// words returns the banned-word filter, rebuilt only when the setting changed.
func (s *Service) wordFilter(ctx context.Context) (*Filter, error) {
	if s.d.Settings == nil {
		return NewFilter(settings.DefaultChatBannedWords), nil
	}
	snap, err := s.d.Settings.Get(ctx)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.filter == nil || !slices.Equal(s.filterWords, snap.ChatBannedWords) {
		s.filterWords = slices.Clone(snap.ChatBannedWords)
		s.filter = NewFilter(snap.ChatBannedWords)
	}
	return s.filter, nil
}

func messageProto(id pgtype.UUID, channel, body string, created pgtype.Timestamptz, sender *monarchv1.UserSummary, c *monarchv1.PlayerCosmetics) *monarchv1.ChatMessage {
	return &monarchv1.ChatMessage{
		Id: uuid.UUID(id.Bytes).String(), Channel: channel, Sender: sender, SenderCosmetics: c,
		Body: body, CreatedAt: tsProto(created),
	}
}

// ListMessages returns recent messages of a readable channel, oldest first.
func (s *Service) ListMessages(ctx context.Context, req *connect.Request[monarchv1.ListMessagesRequest]) (*connect.Response[monarchv1.ListMessagesResponse], error) {
	m := req.Msg
	ch, ok := parseChannel(m.GetChannel())
	if !ok {
		return nil, invalid()
	}
	var before pgtype.UUID
	if m.GetBeforeId() != "" {
		id, err := uuid.Parse(m.GetBeforeId())
		if err != nil {
			return nil, invalid()
		}
		before = pgUUID(id)
	}
	limit := int32(defaultHistory)
	if m.GetLimit() > 0 {
		limit = int32(min(m.GetLimit(), maxHistory))
	}
	q := s.d.Queries
	if err := authorizeRead(ctx, q, ch, viewer(ctx)); err != nil {
		return nil, s.wrap(err)
	}
	rows, err := q.ListChatHistory(ctx, store.ListChatHistoryParams{Channel: ch.name, BeforeID: before, PageLimit: limit})
	if err != nil {
		return nil, s.internal(err)
	}
	var dfl cosmeticDefaults
	if len(rows) > 0 {
		items, err := q.ListDefaultItems(ctx)
		if err != nil {
			return nil, s.internal(err)
		}
		dfl = loadDefaults(items)
	}
	out := make([]*monarchv1.ChatMessage, 0, len(rows))
	for i := len(rows) - 1; i >= 0; i-- { // the query is newest first
		r := rows[i]
		out = append(out, messageProto(r.ID, r.Channel, r.Body, r.CreatedAt, account.Summary(r.User), dfl.of(r.User)))
	}
	return connect.NewResponse(&monarchv1.ListMessagesResponse{Messages: out}), nil
}

// checkMute returns the muted error while the user has an active mute.
func (s *Service) checkMute(ctx context.Context, user uuid.UUID, now time.Time) error {
	mute, err := s.d.Queries.GetChatMute(ctx, store.GetChatMuteParams{UserID: pgUUID(user), Now: pgTime(now)})
	if err == nil {
		return s.mutedError(mute.MutedUntil.Time)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return s.internal(err)
	}
	return nil
}

func (s *Service) mutedError(until time.Time) error {
	return apperr.New(connect.CodePermissionDenied, fmt.Sprintf(apperr.MsgChatMutedFmt, until.In(vietnamTime).Format("15:04 02/01/2006")))
}

// SendMessage posts a message: login, channel permission, mute, normalisation,
// banned-word masking, then store and publish.
func (s *Service) SendMessage(ctx context.Context, req *connect.Request[monarchv1.SendMessageRequest]) (*connect.Response[monarchv1.SendMessageResponse], error) {
	p, ok := principal.From(ctx)
	if !ok {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	ch, ok := parseChannel(req.Msg.GetChannel())
	if !ok {
		return nil, invalid()
	}
	q := s.d.Queries
	now := s.d.Now().UTC()
	u, err := q.GetUserByID(ctx, pgUUID(p.UserID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	// The auth interceptor already refuses these sessions; check again here.
	if u.DeletedAt.Valid || (u.BannedUntil.Valid && (u.BannedUntil.InfinityModifier == pgtype.Infinity || u.BannedUntil.Time.After(now))) {
		return nil, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	if err := authorizeSend(ctx, q, ch, p.UserID, now); err != nil {
		return nil, s.wrap(err)
	}
	if err := s.checkMute(ctx, p.UserID, now); err != nil {
		return nil, err
	}
	body, err := Normalize(req.Msg.GetBody())
	switch {
	case errors.Is(err, ErrEmpty):
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgChatEmpty)
	case errors.Is(err, ErrTooLong):
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgChatTooLong)
	}
	filter, err := s.wordFilter(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	body = filter.Mask(body)
	// Everything that can fail is loaded before the insert, so a failure
	// cannot leave a stored message that was never delivered (and that the
	// client would send again).
	items, err := q.ListDefaultItems(ctx)
	if err != nil {
		return nil, s.internal(err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		return nil, s.internal(err)
	}
	// The insert itself refuses a sender muted in the meantime.
	row, err := q.InsertChatMessage(ctx, store.InsertChatMessageParams{
		ID: pgUUID(id), Channel: ch.name, UserID: pgUUID(p.UserID), Body: body, CreatedAt: pgTime(now),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		if err := s.checkMute(ctx, p.UserID, now); err != nil {
			return nil, err
		}
		return nil, apperr.New(connect.CodePermissionDenied, apperr.MsgChatNotAllowed)
	}
	if err != nil {
		return nil, s.internal(err)
	}
	msg := messageProto(row.ID, row.Channel, row.Body, row.CreatedAt, account.Summary(u), loadDefaults(items).of(u))
	ev := &monarchv1.ServerEvent{Payload: &monarchv1.ServerEvent_ChatMessagePosted{ChatMessagePosted: &monarchv1.ChatMessagePosted{Message: msg}}}
	if err := s.d.Bus.Publish(context.WithoutCancel(ctx), realtime.ChatTopic(ch.name), ev); err != nil {
		s.d.Log.Error("publish ChatMessagePosted", "err", err, "channel", ch.name)
	}
	return connect.NewResponse(&monarchv1.SendMessageResponse{Message: msg}), nil
}

// SubscribeChannel adds the channel topic to one WebSocket connection after a
// read-permission check. The hub applies it asynchronously and only for the
// connection's own owner.
func (s *Service) SubscribeChannel(ctx context.Context, req *connect.Request[monarchv1.SubscribeChannelRequest]) (*connect.Response[monarchv1.SubscribeChannelResponse], error) {
	connID, err := uuid.Parse(req.Msg.GetConnectionId())
	if err != nil {
		return nil, invalid()
	}
	ch, ok := parseChannel(req.Msg.GetChannel())
	if !ok {
		return nil, invalid()
	}
	who := viewer(ctx)
	if err := authorizeRead(ctx, s.d.Queries, ch, who); err != nil {
		return nil, s.wrap(err)
	}
	if err := s.d.Bus.WatchConn(ctx, connID, who, realtime.ChatTopic(ch.name)); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.SubscribeChannelResponse{}), nil
}

// UnsubscribeChannel drops the channel from the connection. It succeeds for
// any well-formed channel, readable or not.
func (s *Service) UnsubscribeChannel(ctx context.Context, req *connect.Request[monarchv1.UnsubscribeChannelRequest]) (*connect.Response[monarchv1.UnsubscribeChannelResponse], error) {
	connID, err := uuid.Parse(req.Msg.GetConnectionId())
	if err != nil {
		return nil, invalid()
	}
	ch, ok := parseChannel(req.Msg.GetChannel())
	if !ok {
		return nil, invalid()
	}
	if err := s.d.Bus.UnwatchConn(ctx, connID, viewer(ctx), realtime.ChatTopic(ch.name)); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&monarchv1.UnsubscribeChannelResponse{}), nil
}

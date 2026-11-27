package ratelimit

import (
	"context"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
)

type subjectKind int

const (
	byIP subjectKind = iota
	byEmail
	byUser
	byUserOrIP
)

type limit struct {
	Rule
	by subjectKind
}

var (
	ruleDefault = limit{Rule{"default", 300, time.Minute}, byUserOrIP}

	rules = map[string][]limit{
		monarchv1connect.AuthServiceRegisterProcedure: {{Rule{"register:ip", 5, time.Hour}, byIP}},
		monarchv1connect.AuthServiceLoginProcedure: {
			{Rule{"login:ip", 10, time.Minute}, byIP},
			{Rule{"login:email", 5, time.Minute}, byEmail},
		},
		monarchv1connect.AuthServiceRequestPasswordResetProcedure: {
			{Rule{"reset-request:ip", 3, time.Hour}, byIP},
			{Rule{"reset-request:email", 3, time.Hour}, byEmail},
		},
		monarchv1connect.AuthServiceVerifyEmailProcedure:   {{Rule{"verify-email:ip", 10, time.Minute}, byIP}},
		monarchv1connect.AuthServiceResetPasswordProcedure: {{Rule{"reset-password:ip", 10, time.Minute}, byIP}},
		monarchv1connect.AuthServiceResendVerificationEmailProcedure: {
			{Rule{"resend-verification:user", 3, time.Hour}, byUser},
		},
		monarchv1connect.AccountServiceSetAppearanceProcedure: {{Rule{"set-appearance:user", 60, time.Minute}, byUser}},
		monarchv1connect.ShopServiceBuyProcedure:              {{Rule{"buy:user", 30, time.Minute}, byUser}},
		monarchv1connect.GameServiceCreateRoomProcedure:       {{Rule{"create-room:user", 20, time.Minute}, byUser}},
		monarchv1connect.GameServiceOfferDrawProcedure:        {{Rule{"offer-draw:user", 10, time.Minute}, byUser}},
		monarchv1connect.GameServiceJoinRoomProcedure:         {{Rule{"join-room:user", 30, time.Minute}, byUser}},
		monarchv1connect.RealtimeServiceIssueTicketProcedure:  {{Rule{"issue-ticket", 30, time.Minute}, byUserOrIP}},

		monarchv1connect.GameServiceMakeMoveProcedure:          {{Rule{"make-move", 120, time.Minute}, byUserOrIP}},
		monarchv1connect.GameServiceGetGameProcedure:           {{Rule{"get-game", 120, time.Minute}, byUserOrIP}},
		monarchv1connect.GameServiceResignProcedure:            {{Rule{"resign", 10, time.Minute}, byUserOrIP}},
		monarchv1connect.GameServiceAbortProcedure:             {{Rule{"abort", 10, time.Minute}, byUserOrIP}},
		monarchv1connect.GameServiceRespondDrawProcedure:       {{Rule{"respond-draw", 20, time.Minute}, byUserOrIP}},
		monarchv1connect.GameServiceWatchGameProcedure:         {{Rule{"watch-game", 60, time.Minute}, byUserOrIP}},
		monarchv1connect.GameServiceUnwatchGameProcedure:       {{Rule{"unwatch-game", 60, time.Minute}, byUserOrIP}},
		monarchv1connect.MatchmakingServiceJoinQueueProcedure:  {{Rule{"join-queue", 30, time.Minute}, byUserOrIP}},
		monarchv1connect.MatchmakingServiceLeaveQueueProcedure: {{Rule{"leave-queue", 30, time.Minute}, byUserOrIP}},
		monarchv1connect.ReportServiceReportPlayerProcedure:    {{Rule{"report-player", 10, time.Hour}, byUserOrIP}},
		monarchv1connect.ChatServiceSendMessageProcedure: {
			{Rule{"chat-send:user", 5, 10 * time.Second}, byUser},
			{Rule{"chat-send-min:user", 20, time.Minute}, byUser},
		},
		monarchv1connect.ChatServiceListMessagesProcedure:       {{Rule{"chat-list", 60, time.Minute}, byUserOrIP}},
		monarchv1connect.ChatServiceSubscribeChannelProcedure:   {{Rule{"chat-subscribe", 60, time.Minute}, byUserOrIP}},
		monarchv1connect.ChatServiceUnsubscribeChannelProcedure: {{Rule{"chat-subscribe", 60, time.Minute}, byUserOrIP}},
	}
)

// NewInterceptor enforces the fixed rule table. It must run after the auth
// interceptor so that the logged-in user is known.
func NewInterceptor(l *Limiter, trusted []netip.Prefix) connect.Interceptor {
	return &interceptor{l: l, trusted: trusted}
}

type interceptor struct {
	l       *Limiter
	trusted []netip.Prefix
}

type hasEmail interface{ GetEmail() string }

func (i *interceptor) check(ctx context.Context, procedure, peer string, h http.Header, msg any) error {
	ip := subjectIP(ClientIP(peer, h, i.trusted))
	user := ""
	if p, ok := principal.From(ctx); ok {
		user = p.UserID.String()
	}
	list, ok := rules[procedure]
	if !ok {
		list = []limit{ruleDefault}
	}
	var worst time.Duration
	blocked := false
	for _, r := range list {
		subject := ""
		switch r.by {
		case byIP:
			subject = "ip:" + ip
		case byUser:
			if user == "" {
				subject = "ip:" + ip
			} else {
				subject = "user:" + user
			}
		case byUserOrIP:
			if user != "" {
				subject = "user:" + user
			} else {
				subject = "ip:" + ip
			}
		case byEmail:
			e, ok := msg.(hasEmail)
			if !ok {
				continue
			}
			subject = "email:" + normalizeEmail(e.GetEmail())
		}
		if ok, retry := i.l.Allow(ctx, r.Rule, subject); !ok {
			blocked = true
			if retry > worst {
				worst = retry
			}
		}
	}
	if !blocked {
		return nil
	}
	ce := apperr.RateLimited(worst)
	secs := int((worst + time.Second - 1) / time.Second)
	if secs < 1 {
		secs = 1
	}
	ce.Meta().Set("Retry-After", strconv.Itoa(secs))
	return ce
}

func normalizeEmail(s string) string {
	if n, err := account.NormalizeEmail(s); err == nil {
		return n
	}
	return strings.ToLower(strings.TrimSpace(s))
}

func (i *interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		if err := i.check(ctx, req.Spec().Procedure, req.Peer().Addr, req.Header(), req.Any()); err != nil {
			return nil, err
		}
		return next(ctx, req)
	}
}

func (i *interceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

func (i *interceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		if err := i.check(ctx, conn.Spec().Procedure, conn.Peer().Addr, conn.RequestHeader(), nil); err != nil {
			return err
		}
		return next(ctx, conn)
	}
}

// rulePreAuth is the coarse per-IP ceiling applied before authentication, so
// unauthenticated floods cannot reach the session lookup in the database.
var rulePreAuth = Rule{"preauth", 1200, time.Minute}

// NewPreAuthInterceptor limits every request per (masked) client IP at 1200
// per minute. It must run before the auth interceptor.
func NewPreAuthInterceptor(l *Limiter, trusted []netip.Prefix) connect.Interceptor {
	return NewPreAuthInterceptorWithRule(l, trusted, rulePreAuth)
}

// NewPreAuthInterceptorWithRule is NewPreAuthInterceptor with a custom rule
// (used by tests to keep the limit small).
func NewPreAuthInterceptorWithRule(l *Limiter, trusted []netip.Prefix, rule Rule) connect.Interceptor {
	return &preAuth{l: l, trusted: trusted, rule: rule}
}

type preAuth struct {
	l       *Limiter
	trusted []netip.Prefix
	rule    Rule
}

func (p *preAuth) check(ctx context.Context, peer string, h http.Header) error {
	ip := subjectIP(ClientIP(peer, h, p.trusted))
	ok, retry := p.l.Allow(ctx, p.rule, "ip:"+ip)
	if ok {
		return nil
	}
	ce := apperr.RateLimited(retry)
	secs := int((retry + time.Second - 1) / time.Second)
	if secs < 1 {
		secs = 1
	}
	ce.Meta().Set("Retry-After", strconv.Itoa(secs))
	return ce
}

func (p *preAuth) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		if err := p.check(ctx, req.Peer().Addr, req.Header()); err != nil {
			return nil, err
		}
		return next(ctx, req)
	}
}

func (p *preAuth) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

func (p *preAuth) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		if err := p.check(ctx, conn.Peer().Addr, conn.RequestHeader()); err != nil {
			return err
		}
		return next(ctx, conn)
	}
}

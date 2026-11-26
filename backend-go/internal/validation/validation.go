// Package validation provides the request-validation Connect interceptor.
// It wraps protovalidate but never sends rule details to clients: violations
// become a generic Vietnamese message, other failures become Internal.
package validation

import (
	"context"
	"errors"
	"log/slog"

	"buf.build/go/protovalidate"
	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"monarch/backend/internal/apperr"
)

type interceptor struct{ v protovalidate.Validator }

// NewInterceptor returns an interceptor validating every incoming request
// message against its protovalidate annotations.
func NewInterceptor() (connect.Interceptor, error) {
	v, err := protovalidate.New()
	if err != nil {
		return nil, err
	}
	return &interceptor{v: v}, nil
}

func (i *interceptor) check(msg any) error {
	m, ok := msg.(proto.Message)
	if !ok {
		return nil
	}
	err := i.v.Validate(m)
	if err == nil {
		return nil
	}
	var verr *protovalidate.ValidationError
	if errors.As(err, &verr) {
		slog.Warn("request validation failed", "err", err)
		return apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	slog.Error("request validator failure", "err", err)
	return apperr.New(connect.CodeInternal, apperr.MsgInternal)
}

func (i *interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		if err := i.check(req.Any()); err != nil {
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
		return next(ctx, &streamConn{StreamingHandlerConn: conn, i: i})
	}
}

type streamConn struct {
	connect.StreamingHandlerConn
	i *interceptor
}

func (c *streamConn) Receive(msg any) error {
	if err := c.StreamingHandlerConn.Receive(msg); err != nil {
		return err
	}
	return c.i.check(msg)
}

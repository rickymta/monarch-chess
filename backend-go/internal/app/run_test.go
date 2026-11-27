package app

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

type fakeWorker func(ctx context.Context) error

func (f fakeWorker) Run(ctx context.Context) error { return f(ctx) }

func TestRunAllReturnsFailureAndCancelsOthers(t *testing.T) {
	boom := errors.New("boom")
	stopped := make(chan struct{})
	runners := []namedWorker{
		{"steady", fakeWorker(func(ctx context.Context) error {
			<-ctx.Done()
			close(stopped)
			return ctx.Err()
		})},
		{"failing", fakeWorker(func(ctx context.Context) error { return boom })},
	}
	done := make(chan error, 1)
	go func() { done <- runAll(context.Background(), runners) }()
	select {
	case err := <-done:
		if !errors.Is(err, boom) || !strings.Contains(err.Error(), "failing") {
			t.Fatalf("err = %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("runAll did not return")
	}
	select {
	case <-stopped:
	default:
		t.Fatal("the other worker was not cancelled")
	}
}

func TestRunAllCancellationIsClean(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := runAll(ctx, []namedWorker{{"w", fakeWorker(func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() })}})
	if err != nil {
		t.Fatalf("err = %v", err)
	}
}

// Package mail sends transactional email (verification, password reset).
package mail

import (
	"context"
	"sync"
)

// Message is a single outgoing email with a plain-text and an HTML body.
type Message struct {
	To, Subject, Text, HTML string
}

// Sender delivers messages.
type Sender interface {
	Send(ctx context.Context, m Message) error
}

// Fake records messages in memory; safe for concurrent use. Intended for tests.
type Fake struct {
	mu   sync.Mutex
	sent []Message
}

// Send records m.
func (f *Fake) Send(_ context.Context, m Message) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, m)
	return nil
}

// Sent returns a copy of all recorded messages.
func (f *Fake) Sent() []Message {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Message(nil), f.sent...)
}

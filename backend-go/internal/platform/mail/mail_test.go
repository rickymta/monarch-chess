package mail

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
)

func TestTemplatesContainLink(t *testing.T) {
	link := "http://localhost:5173/xac-minh-email?token=abc"
	cases := map[string]Message{
		"Xác minh email Monarch":   VerifyEmail("<b>Quan</b>", link),
		"Đặt lại mật khẩu Monarch": ResetPassword("<b>Quan</b>", link),
	}
	for subject, m := range cases {
		if m.Subject != subject {
			t.Errorf("subject = %q, want %q", m.Subject, subject)
		}
		if !strings.Contains(m.Text, link) || !strings.Contains(m.HTML, link) {
			t.Errorf("%s: link missing in text or html", subject)
		}
		if strings.Contains(m.HTML, "<b>Quan</b>") || !strings.Contains(m.HTML, "&lt;b&gt;Quan&lt;/b&gt;") {
			t.Errorf("%s: display name not escaped: %s", subject, m.HTML)
		}
	}
}

func TestFakeConcurrent(t *testing.T) {
	f := &Fake{}
	done := make(chan struct{})
	for i := 0; i < 20; i++ {
		go func() {
			_ = f.Send(context.Background(), Message{To: "a@b.c"})
			_ = f.Sent()
			done <- struct{}{}
		}()
	}
	for i := 0; i < 20; i++ {
		<-done
	}
	if len(f.Sent()) != 20 {
		t.Fatalf("sent = %d", len(f.Sent()))
	}
}

func TestSMTPAgainstMailpit(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	ctx := context.Background()
	c, err := testcontainers.GenericContainer(ctx, testcontainers.GenericContainerRequest{
		ContainerRequest: testcontainers.ContainerRequest{
			Image:        "axllent/mailpit:latest",
			ExposedPorts: []string{"1025/tcp", "8025/tcp"},
			WaitingFor:   wait.ForHTTP("/api/v1/messages").WithPort("8025/tcp").WithStartupTimeout(60 * time.Second),
		},
		Started: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = testcontainers.TerminateContainer(c) })
	host, _ := c.Host(ctx)
	smtpPort, _ := c.MappedPort(ctx, "1025/tcp")
	httpPort, _ := c.MappedPort(ctx, "8025/tcp")

	s := NewSMTP(fmt.Sprintf("%s:%s", host, smtpPort.Port()), "Monarch <no-reply@monarch.local>", "", "")
	m := VerifyEmail("Quân", "http://localhost:5173/xac-minh-email?token=abc")
	m.To = "user@example.com"
	if err := s.Send(ctx, m); err != nil {
		t.Fatal(err)
	}

	resp, err := http.Get(fmt.Sprintf("http://%s:%s/api/v1/messages", host, httpPort.Port()))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct {
		Messages []struct {
			Subject string
			From    struct{ Name, Address string }
		}
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if len(out.Messages) != 1 || out.Messages[0].Subject != "Xác minh email Monarch" {
		t.Fatalf("messages: %+v", out.Messages)
	}
	if out.Messages[0].From.Address != "no-reply@monarch.local" {
		t.Fatalf("from: %+v", out.Messages[0].From)
	}
}

func TestSMTPCredentialsRequireSTARTTLS(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	ctx := context.Background()
	c, err := testcontainers.GenericContainer(ctx, testcontainers.GenericContainerRequest{
		ContainerRequest: testcontainers.ContainerRequest{
			Image:        "axllent/mailpit:latest",
			ExposedPorts: []string{"1025/tcp", "8025/tcp"},
			WaitingFor:   wait.ForHTTP("/api/v1/messages").WithPort("8025/tcp").WithStartupTimeout(60 * time.Second),
		},
		Started: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = testcontainers.TerminateContainer(c) })
	host, _ := c.Host(ctx)
	smtpPort, _ := c.MappedPort(ctx, "1025/tcp")
	httpPort, _ := c.MappedPort(ctx, "8025/tcp")

	s := NewSMTP(fmt.Sprintf("%s:%s", host, smtpPort.Port()), "Monarch <no-reply@monarch.local>", "user", "secret")
	m := VerifyEmail("Quân", "http://localhost:5173/xac-minh-email?token=abc")
	m.To = "user@example.com"
	if err := s.Send(ctx, m); err == nil || !strings.Contains(err.Error(), "STARTTLS") {
		t.Fatalf("expected STARTTLS error, got %v", err)
	}
	resp, err := http.Get(fmt.Sprintf("http://%s:%s/api/v1/messages", host, httpPort.Port()))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct{ Total int }
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if out.Total != 0 {
		t.Fatalf("mailpit received %d messages, want 0", out.Total)
	}
}

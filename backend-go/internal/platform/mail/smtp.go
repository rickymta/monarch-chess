package mail

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"net"
	netmail "net/mail"
	"net/smtp"
	"strings"
	"time"
)

const smtpTimeout = 10 * time.Second

type smtpSender struct {
	addr, from       string // from is the full From header value, e.g. "Monarch <a@b>"
	username, passwd string
}

// NewSMTP returns a Sender using net/smtp against addr (host:port). from may be
// "Name <addr>" or a bare address. With an empty username STARTTLS is
// opportunistic (dev/Mailpit); with a username STARTTLS is mandatory and the
// client authenticates with PLAIN after the TLS upgrade.
func NewSMTP(addr, from, username, password string) Sender {
	return &smtpSender{addr: addr, from: from, username: username, passwd: password}
}

func (s *smtpSender) Send(ctx context.Context, m Message) error {
	sender, err := netmail.ParseAddress(s.from)
	if err != nil {
		return fmt.Errorf("mail: parse from: %w", err)
	}
	rcpt, err := netmail.ParseAddress(m.To)
	if err != nil {
		return fmt.Errorf("mail: parse to: %w", err)
	}
	body, err := build(sender, rcpt, m)
	if err != nil {
		return err
	}

	deadline := time.Now().Add(smtpTimeout)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	dctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()

	conn, err := (&net.Dialer{}).DialContext(dctx, "tcp", s.addr)
	if err != nil {
		return fmt.Errorf("mail: dial: %w", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(deadline)
	// Abort blocked I/O if ctx is cancelled mid-conversation.
	stop := context.AfterFunc(dctx, func() { _ = conn.SetDeadline(time.Unix(1, 0)) })
	defer stop()

	host, _, _ := net.SplitHostPort(s.addr)
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		return fmt.Errorf("mail: handshake: %w", err)
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
			return fmt.Errorf("mail: starttls: %w", err)
		}
	} else if s.username != "" {
		return errors.New("mail: server does not offer STARTTLS; refusing to send with credentials")
	}
	if s.username != "" {
		if err := c.Auth(smtp.PlainAuth("", s.username, s.passwd, host)); err != nil {
			return fmt.Errorf("mail: auth: %w", err)
		}
	}
	if err := c.Mail(sender.Address); err != nil {
		return fmt.Errorf("mail: MAIL FROM: %w", err)
	}
	if err := c.Rcpt(rcpt.Address); err != nil {
		return fmt.Errorf("mail: RCPT TO: %w", err)
	}
	w, err := c.Data()
	if err != nil {
		return fmt.Errorf("mail: DATA: %w", err)
	}
	if _, err := w.Write(body); err != nil {
		return fmt.Errorf("mail: write: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("mail: finish: %w", err)
	}
	_ = c.Quit() // message already accepted; QUIT failure is harmless
	return nil
}

// build renders the RFC 5322 message: multipart/alternative, UTF-8, base64 parts.
func build(from, to *netmail.Address, m Message) ([]byte, error) {
	var rnd [12]byte
	if _, err := rand.Read(rnd[:]); err != nil {
		return nil, err
	}
	boundary := "monarch-" + hex.EncodeToString(rnd[:])
	domain := "monarch.local"
	if i := strings.LastIndexByte(from.Address, '@'); i >= 0 {
		domain = from.Address[i+1:]
	}

	var b bytes.Buffer
	h := func(k, v string) { b.WriteString(k + ": " + v + "\r\n") }
	h("From", from.String())
	h("To", to.String())
	h("Subject", mime.QEncoding.Encode("utf-8", m.Subject))
	h("Date", time.Now().Format(time.RFC1123Z))
	h("Message-ID", "<"+hex.EncodeToString(rnd[:])+"@"+domain+">")
	h("MIME-Version", "1.0")
	h("Content-Type", `multipart/alternative; boundary="`+boundary+`"`)
	b.WriteString("\r\n")
	part := func(ctype, content string) {
		b.WriteString("--" + boundary + "\r\n")
		b.WriteString("Content-Type: " + ctype + "; charset=UTF-8\r\n")
		b.WriteString("Content-Transfer-Encoding: base64\r\n\r\n")
		enc := base64.StdEncoding.EncodeToString([]byte(content))
		for len(enc) > 76 {
			b.WriteString(enc[:76] + "\r\n")
			enc = enc[76:]
		}
		b.WriteString(enc + "\r\n")
	}
	part("text/plain", m.Text)
	part("text/html", m.HTML)
	b.WriteString("--" + boundary + "--\r\n")
	return b.Bytes(), nil
}

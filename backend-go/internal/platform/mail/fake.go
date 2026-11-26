package mail

// Compile-time interface checks.
var (
	_ Sender = (*Fake)(nil)
	_ Sender = (*smtpSender)(nil)
)

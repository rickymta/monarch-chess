package config

import (
	"log/slog"
	"testing"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestLoadDefaults(t *testing.T) {
	c, err := Load(env(nil))
	if err != nil {
		t.Fatal(err)
	}
	if c.HTTPAddr != ":8080" || c.MetricsAddr != ":9090" || c.LogLevel != slog.LevelInfo || c.CookieSecure {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	if len(c.PublicOrigins) != 2 || c.PublicOrigins[1] != "http://localhost:5174" {
		t.Fatalf("origins: %v", c.PublicOrigins)
	}
	if c.SMTPAddr != "mailpit:1025" || c.BootstrapAdminEmail != "" {
		t.Fatalf("unexpected: %+v", c)
	}
}

func TestLoadOverrides(t *testing.T) {
	c, err := Load(env(map[string]string{
		"HTTP_ADDR": ":1", "COOKIE_SECURE": "true", "LOG_LEVEL": "debug",
		"PUBLIC_ORIGINS": " https://a.example , https://b.example ,",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if c.HTTPAddr != ":1" || !c.CookieSecure || c.LogLevel != slog.LevelDebug {
		t.Fatalf("%+v", c)
	}
	if len(c.PublicOrigins) != 2 || c.PublicOrigins[0] != "https://a.example" {
		t.Fatalf("origins: %v", c.PublicOrigins)
	}
}

func TestLoadInvalid(t *testing.T) {
	if _, err := Load(env(map[string]string{"COOKIE_SECURE": "maybe"})); err == nil {
		t.Fatal("want error for COOKIE_SECURE")
	}
	if _, err := Load(env(map[string]string{"LOG_LEVEL": "loud"})); err == nil {
		t.Fatal("want error for LOG_LEVEL")
	}
}

func TestLoadPublicURL(t *testing.T) {
	c, err := Load(env(map[string]string{"PUBLIC_URL": "http://x/"}))
	if err != nil {
		t.Fatal(err)
	}
	if c.PublicURL != "http://x" {
		t.Fatalf("PublicURL = %q", c.PublicURL)
	}
	d, _ := Load(env(nil))
	if d.PublicURL != "http://localhost:5173" {
		t.Fatalf("default PublicURL = %q", d.PublicURL)
	}
}

func TestLoadSMTPCredentials(t *testing.T) {
	d, _ := Load(env(nil))
	if d.SMTPUsername != "" || d.SMTPPassword != "" {
		t.Fatalf("defaults: %+v", d)
	}
	c, err := Load(env(map[string]string{"SMTP_USERNAME": "u", "SMTP_PASSWORD": "p"}))
	if err != nil {
		t.Fatal(err)
	}
	if c.SMTPUsername != "u" || c.SMTPPassword != "p" {
		t.Fatalf("%+v", c)
	}
}

func TestLoadTrustedProxies(t *testing.T) {
	d, err := Load(env(nil))
	if err != nil {
		t.Fatal(err)
	}
	if len(d.TrustedProxies) != 6 || d.TrustedProxies[0].String() != "10.0.0.0/8" {
		t.Fatalf("default TrustedProxies = %v", d.TrustedProxies)
	}
	c, err := Load(env(map[string]string{"TRUSTED_PROXIES": "203.0.113.0/24, 2001:db8::/32"}))
	if err != nil || len(c.TrustedProxies) != 2 {
		t.Fatalf("override = %v, %v", c.TrustedProxies, err)
	}
	if _, err := Load(env(map[string]string{"TRUSTED_PROXIES": "10.0.0.0/8,nope"})); err == nil {
		t.Fatal("want error for invalid CIDR")
	}
}

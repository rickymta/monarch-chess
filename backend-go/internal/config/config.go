// Package config loads api configuration from environment variables.
package config

import (
	"fmt"
	"log/slog"
	"net/netip"
	"strconv"
	"strings"
)

// Config holds all runtime settings of the api binary.
type Config struct {
	HTTPAddr            string
	MetricsAddr         string
	DatabaseURL         string
	RedisURL            string
	PublicOrigins       []string
	PublicURL           string
	CookieSecure        bool
	SMTPAddr            string
	SMTPUsername        string
	SMTPPassword        string
	MailFrom            string
	LogLevel            slog.Level
	BootstrapAdminEmail string
	// TrustedProxies are the CIDRs of reverse proxies whose X-Forwarded-For is honoured.
	TrustedProxies []netip.Prefix
}

const defaultTrustedProxies = "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8,::1/128,fc00::/7"

// Load reads configuration using getenv (e.g. os.Getenv), applying dev defaults.
func Load(getenv func(string) string) (Config, error) {
	get := func(key, def string) string {
		if v := strings.TrimSpace(getenv(key)); v != "" {
			return v
		}
		return def
	}
	c := Config{
		HTTPAddr:            get("HTTP_ADDR", ":8080"),
		MetricsAddr:         get("METRICS_ADDR", ":9090"),
		DatabaseURL:         get("DATABASE_URL", "postgres://monarch:monarch@postgres:5432/monarch?sslmode=disable"),
		RedisURL:            get("REDIS_URL", "redis://redis:6379/0"),
		SMTPAddr:            get("SMTP_ADDR", "mailpit:1025"),
		SMTPUsername:        get("SMTP_USERNAME", ""),
		SMTPPassword:        get("SMTP_PASSWORD", ""),
		MailFrom:            get("MAIL_FROM", "Monarch <no-reply@monarch.local>"),
		BootstrapAdminEmail: get("BOOTSTRAP_ADMIN_EMAIL", ""),
	}
	c.PublicURL = strings.TrimRight(get("PUBLIC_URL", "http://localhost:5173"), "/")
	for _, o := range strings.Split(get("PUBLIC_ORIGINS", "http://localhost:5173,http://localhost:5174"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			c.PublicOrigins = append(c.PublicOrigins, o)
		}
	}
	secure, err := strconv.ParseBool(get("COOKIE_SECURE", "false"))
	if err != nil {
		return Config{}, fmt.Errorf("COOKIE_SECURE: %w", err)
	}
	c.CookieSecure = secure
	for _, p := range strings.Split(get("TRUSTED_PROXIES", defaultTrustedProxies), ",") {
		if p = strings.TrimSpace(p); p == "" {
			continue
		}
		pfx, err := netip.ParsePrefix(p)
		if err != nil {
			return Config{}, fmt.Errorf("TRUSTED_PROXIES: %w", err)
		}
		c.TrustedProxies = append(c.TrustedProxies, pfx)
	}
	if err := c.LogLevel.UnmarshalText([]byte(get("LOG_LEVEL", "info"))); err != nil {
		return Config{}, fmt.Errorf("LOG_LEVEL: %w", err)
	}
	return c, nil
}

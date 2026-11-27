package auth

import (
	"context"

	"monarch/backend/internal/principal"
)

// Role is a user's authorization level.
type Role = principal.Role

// Known roles.
const (
	RolePlayer    = principal.RolePlayer
	RoleModerator = principal.RoleModerator
	RoleAdmin     = principal.RoleAdmin
)

// Scope is the app a session belongs to.
type Scope = principal.Scope

// Principal identifies the authenticated caller of a request.
type Principal = principal.Principal

// WithPrincipal returns ctx carrying p.
func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return principal.With(ctx, p)
}

// PrincipalFrom returns the Principal stored in ctx, if any.
func PrincipalFrom(ctx context.Context) (Principal, bool) { return principal.From(ctx) }

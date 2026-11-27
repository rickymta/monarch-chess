// Package principal carries the authenticated caller through a request
// context. It is separate from auth so that services (which auth itself
// depends on for input validation) can read the caller without an import cycle.
package principal

import (
	"context"

	"github.com/google/uuid"
)

// Role is a user's authorization level.
type Role string

// Known roles.
const (
	RolePlayer    Role = "player"
	RoleModerator Role = "moderator"
	RoleAdmin     Role = "admin"
)

// Rank orders roles for authorization: admin > moderator > player > unknown.
// Every staff hierarchy check (admin console, chat mute) uses it.
func Rank(r Role) int {
	switch r {
	case RoleAdmin:
		return 3
	case RoleModerator:
		return 2
	case RolePlayer:
		return 1
	}
	return 0
}

// Scope names the app a session belongs to: the web app or the admin app.
type Scope string

// Known scopes.
const (
	ScopePlayer Scope = "player"
	ScopeAdmin  Scope = "admin"
)

// Principal identifies the authenticated caller of a request.
type Principal struct {
	UserID    uuid.UUID
	SessionID uuid.UUID
	Role      Role
	Scope     Scope
}

type key struct{}

// With returns ctx carrying p.
func With(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, key{}, p)
}

// From returns the Principal stored in ctx, if any.
func From(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(key{}).(Principal)
	return p, ok
}

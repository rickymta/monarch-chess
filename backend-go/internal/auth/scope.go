package auth

import (
	"net/http"
	"strings"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/principal"
)

// ScopeHeader is sent by the admin app on every request.
const ScopeHeader = "X-Monarch-Scope"

// Scope aliases for callers that already import auth.
const (
	ScopePlayer = principal.ScopePlayer
	ScopeAdmin  = principal.ScopeAdmin
)

const adminProcedurePrefix = "/monarch.v1.Admin"

// AdminScopeProcedures are the non-Admin* RPCs an admin session may call.
var AdminScopeProcedures = map[string]bool{
	monarchv1connect.AuthServiceLoginProcedure:             true,
	monarchv1connect.AuthServiceLogoutProcedure:            true,
	monarchv1connect.AccountServiceGetMeProcedure:          true,
	monarchv1connect.RealtimeServiceIssueTicketProcedure:   true,
	monarchv1connect.SystemServiceGetSystemStatusProcedure: true,
}

// RequestScope tells which app a request comes from: Admin* procedures and
// requests carrying the admin scope header are admin, everything else player.
func RequestScope(procedure string, h http.Header) principal.Scope {
	if strings.HasPrefix(procedure, adminProcedurePrefix) {
		return principal.ScopeAdmin
	}
	if strings.EqualFold(strings.TrimSpace(h.Get(ScopeHeader)), string(principal.ScopeAdmin)) {
		return principal.ScopeAdmin
	}
	return principal.ScopePlayer
}

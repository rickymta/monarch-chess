package admin

import (
	"context"
	"net/http"
	"net/netip"
	"strings"

	"connectrpc.com/connect"

	"monarch/backend/gen/monarch/v1/monarchv1connect"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/ratelimit"
)

const adminPrefix = "/monarch.v1.Admin"

// Procedures maps every admin RPC to the minimum role allowed to call it.
// A procedure missing here is denied (fail closed).
var Procedures = map[string]principal.Role{
	monarchv1connect.AdminStatsServiceGetDashboardProcedure:  principal.RoleModerator,
	monarchv1connect.AdminStatsServiceGetTimeSeriesProcedure: principal.RoleModerator,

	monarchv1connect.AdminUserServiceListUsersProcedure:          principal.RoleModerator,
	monarchv1connect.AdminUserServiceGetUserProcedure:            principal.RoleModerator,
	monarchv1connect.AdminUserServiceBanUserProcedure:            principal.RoleModerator,
	monarchv1connect.AdminUserServiceUnbanUserProcedure:          principal.RoleModerator,
	monarchv1connect.AdminUserServiceRevokeUserSessionsProcedure: principal.RoleModerator,
	monarchv1connect.AdminUserServiceAdjustPointsProcedure:       principal.RoleAdmin,
	monarchv1connect.AdminUserServiceResetRatingProcedure:        principal.RoleAdmin,
	monarchv1connect.AdminUserServiceVerifyUserEmailProcedure:    principal.RoleAdmin,
	monarchv1connect.AdminUserServiceSetUserRoleProcedure:        principal.RoleAdmin,
	monarchv1connect.AdminUserServiceDeleteUserProcedure:         principal.RoleAdmin,
	monarchv1connect.AdminUserServiceRestoreUserProcedure:        principal.RoleAdmin,

	monarchv1connect.AdminGameServiceListGamesProcedure: principal.RoleModerator,
	monarchv1connect.AdminGameServiceGetGameProcedure:   principal.RoleModerator,
	monarchv1connect.AdminGameServiceExportPgnProcedure: principal.RoleModerator,
	monarchv1connect.AdminGameServiceAbortGameProcedure: principal.RoleModerator,
	monarchv1connect.AdminGameServiceAnnulGameProcedure: principal.RoleModerator,

	monarchv1connect.AdminReportServiceListReportsProcedure:   principal.RoleModerator,
	monarchv1connect.AdminReportServiceResolveReportProcedure: principal.RoleModerator,
	monarchv1connect.AdminReportServiceDismissReportProcedure: principal.RoleModerator,

	monarchv1connect.AdminChatServiceListChatMessagesProcedure:  principal.RoleModerator,
	monarchv1connect.AdminChatServiceDeleteChatMessageProcedure: principal.RoleModerator,
	monarchv1connect.AdminChatServiceMuteUserProcedure:          principal.RoleModerator,
	monarchv1connect.AdminChatServiceUnmuteUserProcedure:        principal.RoleModerator,

	monarchv1connect.AdminCatalogServiceListItemsProcedure:     principal.RoleAdmin,
	monarchv1connect.AdminCatalogServiceUpdateItemProcedure:    principal.RoleAdmin,
	monarchv1connect.AdminCatalogServiceGetSalesStatsProcedure: principal.RoleAdmin,

	monarchv1connect.AdminSettingsServiceGetSettingsProcedure:    principal.RoleAdmin,
	monarchv1connect.AdminSettingsServiceUpdateSettingsProcedure: principal.RoleAdmin,
	monarchv1connect.AdminSettingsServiceSetMaintenanceProcedure: principal.RoleAdmin,
	monarchv1connect.AdminSettingsServiceSetBannerProcedure:      principal.RoleAdmin,

	monarchv1connect.AdminAuditServiceListAuditLogProcedure: principal.RoleAdmin,

	monarchv1connect.AdminProgressionServiceListOutboxProcedure:  principal.RoleAdmin,
	monarchv1connect.AdminProgressionServiceRetryOutboxProcedure: principal.RoleAdmin,
}

func rank(r principal.Role) int {
	switch r {
	case principal.RoleAdmin:
		return 3
	case principal.RoleModerator:
		return 2
	case principal.RolePlayer:
		return 1
	}
	return 0
}

// NewInterceptor enforces Procedures on every /monarch.v1.Admin* RPC and
// stamps the caller's IP on the context for audit.Record. It must run after
// the authentication interceptor.
func NewInterceptor(trusted []netip.Prefix) connect.Interceptor {
	return &interceptor{trusted: trusted}
}

type interceptor struct{ trusted []netip.Prefix }

func (i *interceptor) authorize(ctx context.Context, spec connect.Spec, peer connect.Peer, header http.Header) (context.Context, error) {
	if !strings.HasPrefix(spec.Procedure, adminPrefix) {
		return ctx, nil
	}
	p, ok := principal.From(ctx)
	if !ok {
		return ctx, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	if p.Scope != principal.ScopeAdmin {
		// Defence in depth: the auth interceptor already refuses these.
		return ctx, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	min, known := Procedures[spec.Procedure]
	if !known || rank(p.Role) < rank(min) {
		return ctx, apperr.New(connect.CodePermissionDenied, apperr.MsgForbidden)
	}
	return audit.WithIP(ctx, ratelimit.ClientIP(peer.Addr, header, i.trusted)), nil
}

func (i *interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		ctx, err := i.authorize(ctx, req.Spec(), req.Peer(), req.Header())
		if err != nil {
			return nil, err
		}
		return next(ctx, req)
	}
}

func (i *interceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

func (i *interceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		ctx, err := i.authorize(ctx, conn.Spec(), conn.Peer(), conn.RequestHeader())
		if err != nil {
			return err
		}
		return next(ctx, conn)
	}
}

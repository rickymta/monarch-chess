package admin_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/known/emptypb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/admin"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/testenv"
)

func TestEveryAdminProcedureHasRole(t *testing.T) {
	seen := map[string]bool{}
	protoregistry.GlobalFiles.RangeFilesByPackage("monarch.v1", func(fd protoreflect.FileDescriptor) bool {
		svcs := fd.Services()
		for i := 0; i < svcs.Len(); i++ {
			svc := svcs.Get(i)
			if !strings.HasPrefix(string(svc.Name()), "Admin") {
				continue
			}
			ms := svc.Methods()
			for j := 0; j < ms.Len(); j++ {
				proc := "/monarch.v1." + string(svc.Name()) + "/" + string(ms.Get(j).Name())
				seen[proc] = true
				if _, ok := admin.Procedures[proc]; !ok {
					t.Errorf("%s has no entry in admin.Procedures", proc)
				}
			}
		}
		return true
	})
	if len(seen) == 0 {
		t.Fatal("no admin procedures found in the registry")
	}
	for proc := range admin.Procedures {
		if !seen[proc] {
			t.Errorf("admin.Procedures lists unknown procedure %s", proc)
		}
	}
}

func TestUnknownAdminProcedureDenied(t *testing.T) {
	const proc = "/monarch.v1.AdminFooService/Bar"
	h := connect.NewUnaryHandler(proc,
		func(context.Context, *connect.Request[emptypb.Empty]) (*connect.Response[emptypb.Empty], error) {
			return connect.NewResponse(&emptypb.Empty{}), nil
		},
		connect.WithInterceptors(admin.NewInterceptor(nil)))
	mux := http.NewServeMux()
	mux.Handle(proc, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := principal.With(r.Context(), principal.Principal{UserID: uuid.New(), Role: principal.RoleAdmin, Scope: principal.ScopeAdmin})
		h.ServeHTTP(w, r.WithContext(ctx))
	}))
	srv := httptest.NewServer(mux)
	defer srv.Close()
	c := connect.NewClient[emptypb.Empty, emptypb.Empty](srv.Client(), srv.URL+proc)
	_, err := c.CallUnary(context.Background(), connect.NewRequest(&emptypb.Empty{}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("code = %v, want PermissionDenied (err=%v)", connect.CodeOf(err), err)
	}
}

func TestAdminAuthz(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	ctx := context.Background()
	listUsers := func(c interface {
		ListUsers(context.Context, *connect.Request[monarchv1.ListUsersRequest]) (*connect.Response[monarchv1.ListUsersResponse], error)
	}) error {
		_, err := c.ListUsers(ctx, connect.NewRequest(&monarchv1.ListUsersRequest{}))
		return err
	}

	if err := listUsers(api.Guest().Staff.User); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("guest: %v", err)
	}

	p := api.NewPlayer(t, "Plain")
	err := listUsers(p.Staff.User)
	if connect.CodeOf(err) != connect.CodePermissionDenied || !strings.Contains(err.Error(), apperr.MsgForbidden) {
		t.Errorf("player: %v", err)
	}

	p.SetRole(t, "moderator")
	if err := listUsers(p.Staff.User); err != nil {
		t.Errorf("moderator ListUsers: %v", err)
	}
	_, err = p.Staff.Audit.ListAuditLog(ctx, connect.NewRequest(&monarchv1.ListAuditLogRequest{}))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("moderator ListAuditLog: %v", err)
	}

	p.SetRole(t, "admin")
	_, err = p.Staff.Audit.ListAuditLog(ctx, connect.NewRequest(&monarchv1.ListAuditLogRequest{}))
	if err != nil {
		t.Errorf("admin ListAuditLog: %v", err)
	}
}

// An admin RPC refuses a principal that does not carry an admin-scope session,
// whatever its role (defence in depth behind the auth interceptor).
func TestAdminRPCRefusesPlayerScope(t *testing.T) {
	const proc = "/monarch.v1.AdminStatsService/GetDashboard"
	h := connect.NewUnaryHandler(proc,
		func(context.Context, *connect.Request[emptypb.Empty]) (*connect.Response[emptypb.Empty], error) {
			return connect.NewResponse(&emptypb.Empty{}), nil
		},
		connect.WithInterceptors(admin.NewInterceptor(nil)))
	for _, sc := range []principal.Scope{principal.ScopePlayer, ""} {
		mux := http.NewServeMux()
		mux.Handle(proc, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx := principal.With(r.Context(), principal.Principal{UserID: uuid.New(), Role: principal.RoleAdmin, Scope: sc})
			h.ServeHTTP(w, r.WithContext(ctx))
		}))
		srv := httptest.NewServer(mux)
		c := connect.NewClient[emptypb.Empty, emptypb.Empty](srv.Client(), srv.URL+proc)
		_, err := c.CallUnary(context.Background(), connect.NewRequest(&emptypb.Empty{}))
		srv.Close()
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Fatalf("scope %q: code = %v, want Unauthenticated (err=%v)", sc, connect.CodeOf(err), err)
		}
	}
}

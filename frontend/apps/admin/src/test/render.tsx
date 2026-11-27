import { create } from "@bufbuild/protobuf";
import {
  Code,
  ConnectError,
  createRouterTransport,
  type ConnectRouter,
  type Transport,
} from "@connectrpc/connect";
import {
  AccountService,
  AdminStatsService,
  GetDashboardResponseSchema,
  GetMeResponseSchema,
  GetTimeSeriesResponseSchema,
  MeSchema,
  RealtimeService,
  UserSummarySchema,
  Role,
} from "@monarch/api";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { App } from "@/App";
import { createAppRouter } from "@/router";

/**
 * Fake RPC transport. `role` is who getMe reports (null = guest, Unauthenticated);
 * `routes` registers extra services/overrides for the page under test.
 */
export function createTestTransport(
  opts: { role?: Role | null; routes?: (router: ConnectRouter) => void } = {},
): Transport {
  const role = opts.role === undefined ? Role.ADMIN : opts.role;
  return createRouterTransport((router) => {
    router.service(AccountService, {
      getMe: () => {
        if (role === null) throw new ConnectError("Bạn cần đăng nhập", Code.Unauthenticated);
        return create(GetMeResponseSchema, {
          me: create(MeSchema, {
            email: "admin@example.com",
            user: create(UserSummarySchema, { id: "u1", displayName: "Quản trị", role }),
          }),
        });
      },
    });
    router.service(AdminStatsService, {
      getDashboard: () => create(GetDashboardResponseSchema, {}),
      getTimeSeries: () => create(GetTimeSeriesResponseSchema, {}),
    });
    router.service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    opts.routes?.(router);
  });
}

/**
 * Renders the whole admin app at `path` (without the /admin basepath prefix being needed:
 * pass "/admin/..." as in production). Pass a `transport` from createTestTransport, or
 * omit it and give `{ role }` to get the default fake for that role.
 */
export function renderAdmin(
  path: string,
  transport?: Transport,
  opts: { role?: Role | null } = {},
) {
  const t = transport ?? createTestTransport({ role: opts.role });
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), {
    transport: t,
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  });
  return { router, ...render(<App router={router} />) };
}

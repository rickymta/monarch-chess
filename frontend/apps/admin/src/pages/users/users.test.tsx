import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminGameService,
  AdminUserService,
  AdminUserSchema,
  BanUserResponseSchema,
  GetUserResponseSchema,
  ListGamesResponseSchema,
  ListUsersResponseSchema,
  PageInfoSchema,
  Role,
  UserSummarySchema,
  type AdjustPointsRequest,
  type BanUserRequest,
  type ListUsersRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const HOUR = 3600 * 1000;

const adminUser = (id: string, name: string, role: Role) =>
  create(AdminUserSchema, {
    user: create(UserSummarySchema, { id, displayName: name, role }),
    email: `${name.toLowerCase()}@example.com`,
    points: 120n,
  });

function setup(opts: {
  target: ReturnType<typeof adminUser>;
  role: Role;
  onList?: (r: ListUsersRequest) => void;
  onBan?: (r: BanUserRequest) => void;
  onAdjust?: (r: AdjustPointsRequest) => void;
}) {
  return createTestTransport({
    role: opts.role,
    routes: ({ service }) => {
      service(AdminUserService, {
        listUsers: (req) => {
          opts.onList?.(req);
          return create(ListUsersResponseSchema, {
            users: [opts.target],
            page: create(PageInfoSchema, { page: 1, pageSize: 20, total: 1 }),
          });
        },
        getUser: () => create(GetUserResponseSchema, { user: opts.target }),
        banUser: (req) => {
          opts.onBan?.(req);
          return create(BanUserResponseSchema, { user: opts.target });
        },
        adjustPoints: (req) => {
          opts.onAdjust?.(req);
          return { balance: 0n };
        },
      });
      service(AdminGameService, {
        listGames: () => create(ListGamesResponseSchema, {}),
      });
    },
  });
}

const player = adminUser("11111111-1111-4111-8111-111111111111", "Alice", Role.PLAYER);
const boss = adminUser("22222222-2222-4222-8222-222222222222", "Boss", Role.ADMIN);

it("sends the typed search text to listUsers", async () => {
  const queries: string[] = [];
  renderAdmin("/admin/users", setup({ target: player, role: Role.ADMIN, onList: (r) => queries.push(r.query) }));
  await screen.findByText("Alice");
  fireEvent.change(screen.getByLabelText("Tìm người dùng"), { target: { value: "ali" } });
  await waitFor(() => expect(queries).toContain("ali"));
});

it("opens a profile when a row is clicked", async () => {
  renderAdmin("/admin/users", setup({ target: player, role: Role.ADMIN }));
  fireEvent.click(await screen.findByText("Alice"));
  expect(await screen.findByRole("tab", { name: "Tổng quan" })).toBeInTheDocument();
});

it("bans for 24 hours with the typed reason", async () => {
  const sent: BanUserRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.MODERATOR, onBan: (r) => sent.push(r) }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Khoá" }));
  fireEvent.change(screen.getByLabelText("Thời hạn"), { target: { value: "24h" } });
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Spam chat" } });
  const before = Date.now();
  fireEvent.click(screen.getByRole("button", { name: "Khoá người dùng" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  const req = sent[0]!;
  expect(req.reason).toBe("Spam chat");
  expect(req.permanent).toBe(false);
  const until = timestampDate(req.until!).getTime();
  expect(until).toBeGreaterThanOrEqual(before + 24 * HOUR);
  expect(until).toBeLessThan(Date.now() + 24 * HOUR + 1000);
});

it("shows the backend error when the ban is refused", async () => {
  const t = createTestTransport({
    role: Role.MODERATOR,
    routes: ({ service }) => {
      service(AdminUserService, {
        getUser: () => create(GetUserResponseSchema, { user: player }),
        banUser: () => {
          throw new ConnectError("Không đủ quyền", Code.PermissionDenied);
        },
      });
      service(AdminGameService, { listGames: () => create(ListGamesResponseSchema, {}) });
    },
  });
  renderAdmin("/admin/users/" + player.user!.id, t);
  fireEvent.click(await screen.findByRole("button", { name: "Khoá" }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Khoá người dùng" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Không đủ quyền");
});

it("hides admin-only actions from a moderator", async () => {
  renderAdmin("/admin/users/" + player.user!.id, setup({ target: player, role: Role.MODERATOR }));
  await screen.findByRole("button", { name: "Khoá" });
  expect(screen.queryByRole("button", { name: "Cộng/trừ điểm" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Đổi vai trò" })).not.toBeInTheDocument();
});

it("hides every action when a moderator opens an admin profile", async () => {
  renderAdmin("/admin/users/" + boss.user!.id, setup({ target: boss, role: Role.MODERATOR }));
  await screen.findByRole("tab", { name: "Tổng quan" });
  expect(screen.queryByRole("button", { name: "Khoá" })).not.toBeInTheDocument();
});

it("lets an admin adjust points", async () => {
  const sent: AdjustPointsRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN, onAdjust: (r) => sent.push(r) }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Cộng/trừ điểm" }));
  fireEvent.change(screen.getByLabelText("Số điểm (âm để trừ)"), { target: { value: "-50" } });
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Hoàn tác" } });
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.delta).toBe(-50n);
  expect(sent[0]!.reason).toBe("Hoàn tác");
});

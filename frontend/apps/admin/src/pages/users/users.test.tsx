import { create } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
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
  type DeleteUserRequest,
  type ListUsersRequest,
  type RestoreUserRequest,
  type UnbanUserRequest,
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
  onUnban?: (r: UnbanUserRequest) => void;
  onDelete?: (r: DeleteUserRequest) => void;
  onRestore?: (r: RestoreUserRequest) => void;
  deleteError?: boolean;
  gamesError?: boolean;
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
        unbanUser: (req) => {
          opts.onUnban?.(req);
          return { user: opts.target };
        },
        adjustPoints: (req) => {
          opts.onAdjust?.(req);
          return { balance: 0n };
        },
        deleteUser: (req) => {
          opts.onDelete?.(req);
          if (opts.deleteError)
            throw new ConnectError("Tài khoản này đã bị xoá.", Code.FailedPrecondition);
          return { user: opts.target };
        },
        restoreUser: (req) => {
          opts.onRestore?.(req);
          return { user: opts.target };
        },
      });
      service(AdminGameService, {
        listGames: () => {
          if (opts.gamesError) throw new ConnectError("Không tải được ván", Code.Internal);
          return create(ListGamesResponseSchema, {});
        },
      });
    },
  });
}

const player = adminUser("11111111-1111-4111-8111-111111111111", "Alice", Role.PLAYER);
const boss = adminUser("22222222-2222-4222-8222-222222222222", "Boss", Role.ADMIN);

it("sends the typed search text to listUsers", async () => {
  const queries: string[] = [];
  renderAdmin(
    "/admin/users",
    setup({ target: player, role: Role.ADMIN, onList: (r) => queries.push(r.query) }),
  );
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

it("lets an admin change another admin's role but not ban them", async () => {
  renderAdmin("/admin/users/" + boss.user!.id, setup({ target: boss, role: Role.ADMIN }));
  await screen.findByRole("tab", { name: "Tổng quan" });
  expect(await screen.findByRole("button", { name: "Đổi vai trò" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Khoá" })).not.toBeInTheDocument();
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

it("opens a profile with the keyboard", async () => {
  renderAdmin("/admin/users", setup({ target: player, role: Role.ADMIN }));
  const row = (await screen.findByText("Alice")).closest("tr")!;
  expect(row).toHaveAttribute("tabindex", "0");
  fireEvent.keyDown(row, { key: "Enter" });
  expect(await screen.findByRole("tab", { name: "Tổng quan" })).toBeInTheDocument();
});

it("shows the error when the games tab fails to load", async () => {
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN, gamesError: true }),
  );
  fireEvent.click(await screen.findByRole("tab", { name: "Ván gần đây" }));
  expect(await screen.findByText("Không tải được ván")).toBeInTheDocument();
});

it("sends a permanent ban without a deadline", async () => {
  const sent: BanUserRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN, onBan: (r) => sent.push(r) }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Khoá" }));
  fireEvent.change(screen.getByLabelText("Thời hạn"), { target: { value: "permanent" } });
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Gian lận" } });
  fireEvent.click(screen.getByRole("button", { name: "Khoá người dùng" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.permanent).toBe(true);
  expect(sent[0]!.until).toBeUndefined();
});

it("reads a custom ban date as Vietnam time", async () => {
  const sent: BanUserRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN, onBan: (r) => sent.push(r) }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Khoá" }));
  fireEvent.change(screen.getByLabelText("Thời hạn"), { target: { value: "custom" } });
  fireEvent.change(screen.getByLabelText(/Khoá đến/), { target: { value: "2099-01-01T10:00" } });
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Khoá người dùng" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(timestampDate(sent[0]!.until!).toISOString()).toBe("2099-01-01T03:00:00.000Z");
});

it("gives an admin no actions on their own profile", async () => {
  const self = adminUser("u1", "Me", Role.MODERATOR);
  renderAdmin("/admin/users/u1", setup({ target: self, role: Role.ADMIN }));
  await screen.findByRole("tab", { name: "Tổng quan" });
  expect(screen.queryByRole("button", { name: "Khoá" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Đổi vai trò" })).not.toBeInTheDocument();
});

it("keeps role change disabled until the role differs", async () => {
  renderAdmin("/admin/users/" + player.user!.id, setup({ target: player, role: Role.ADMIN }));
  fireEvent.click(await screen.findByRole("button", { name: "Đổi vai trò" }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "x" } });
  const confirm = screen.getAllByRole("button", { name: "Đổi vai trò" }).at(-1)!;
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Vai trò mới"), {
    target: { value: String(Role.MODERATOR) },
  });
  expect(confirm).toBeEnabled();
});

it("unbans with the typed reason", async () => {
  const banned = create(AdminUserSchema, {
    ...player,
    bannedUntil: timestampFromDate(new Date(Date.now() + HOUR)),
  });
  const sent: UnbanUserRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: banned, role: Role.MODERATOR, onUnban: (r) => sent.push(r) }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Mở khoá" }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Nhầm lẫn" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Mở khoá" }).at(-1)!);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.reason).toBe("Nhầm lẫn");
});

it("preselects the current role after a role change", async () => {
  let current = player;
  const t = createTestTransport({
    role: Role.ADMIN,
    routes: ({ service }) => {
      service(AdminUserService, {
        getUser: () => create(GetUserResponseSchema, { user: current }),
        setUserRole: (req) => {
          current = adminUser(player.user!.id, "Alice", req.role);
          return { user: current };
        },
      });
      service(AdminGameService, { listGames: () => create(ListGamesResponseSchema, {}) });
    },
  });
  renderAdmin("/admin/users/" + player.user!.id, t);
  fireEvent.click(await screen.findByRole("button", { name: "Đổi vai trò" }));
  fireEvent.change(screen.getByLabelText("Vai trò mới"), {
    target: { value: String(Role.MODERATOR) },
  });
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Thăng chức" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Đổi vai trò" }).at(-1)!);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await screen.findByText(/Kiểm duyệt viên/);
  fireEvent.click(screen.getByRole("button", { name: "Đổi vai trò" }));
  expect(screen.getByLabelText("Vai trò mới")).toHaveValue(String(Role.MODERATOR));
});

it("shows an audit log link to admins only", async () => {
  const { unmount } = renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN }),
  );
  const link = await screen.findByRole("link", { name: "Xem audit log" });
  expect(link).toHaveAttribute("href", `/admin/audit?actor=${player.user!.id}`);
  unmount();
  renderAdmin("/admin/users/" + player.user!.id, setup({ target: player, role: Role.MODERATOR }));
  await screen.findByRole("tab", { name: "Tổng quan" });
  expect(screen.queryByRole("link", { name: "Xem audit log" })).not.toBeInTheDocument();
});

const deleted = create(AdminUserSchema, { ...player, deletedAt: timestampFromDate(new Date()) });

it("soft-deletes an account with the typed reason", async () => {
  const sent: DeleteUserRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN, onDelete: (r) => sent.push(r) }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Xoá tài khoản" }));
  const confirm = screen.getAllByRole("button", { name: "Xoá tài khoản" }).at(-1)!;
  expect(confirm).toBeDisabled(); // a reason is required
  expect(confirm).toHaveClass("bg-destructive");
  fireEvent.change(screen.getByLabelText(/Lý do/), {
    target: { value: "Yêu cầu của chủ tài khoản" },
  });
  fireEvent.click(confirm);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ userId: player.user!.id, reason: "Yêu cầu của chủ tài khoản" });
});

it("shows the server error when deleting fails", async () => {
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: player, role: Role.ADMIN, deleteError: true }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Xoá tài khoản" }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "x" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Xoá tài khoản" }).at(-1)!);
  expect(await screen.findByRole("alert")).toHaveTextContent("Tài khoản này đã bị xoá.");
});

it("offers delete to admins only", async () => {
  renderAdmin("/admin/users/" + player.user!.id, setup({ target: player, role: Role.MODERATOR }));
  await screen.findByRole("tab", { name: "Tổng quan" });
  expect(screen.queryByRole("button", { name: "Xoá tài khoản" })).not.toBeInTheDocument();
});

it("does not offer to delete another admin", async () => {
  renderAdmin("/admin/users/" + boss.user!.id, setup({ target: boss, role: Role.ADMIN }));
  await screen.findByRole("tab", { name: "Tổng quan" });
  expect(screen.queryByRole("button", { name: "Xoá tài khoản" })).not.toBeInTheDocument();
});

it("labels a deleted account and restores it", async () => {
  const sent: RestoreUserRequest[] = [];
  renderAdmin(
    "/admin/users/" + player.user!.id,
    setup({ target: deleted, role: Role.ADMIN, onRestore: (r) => sent.push(r) }),
  );
  expect((await screen.findAllByText("Đã xoá")).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Xoá tài khoản" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Khoá" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Khôi phục" }));
  fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Xoá nhầm" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Khôi phục" }).at(-1)!);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ userId: player.user!.id, reason: "Xoá nhầm" });
});

it("marks deleted accounts in the list and filters them", async () => {
  const lists: ListUsersRequest[] = [];
  renderAdmin(
    "/admin/users",
    setup({ target: deleted, role: Role.ADMIN, onList: (r) => lists.push(r) }),
  );
  await screen.findByText("Alice");
  expect(screen.getByText("Đã xoá")).toBeInTheDocument();
  expect(lists[0]).toMatchObject({ deletedOnly: false });
  fireEvent.click(screen.getByLabelText("Chỉ tài khoản đã xoá"));
  await waitFor(() => expect(lists.at(-1)).toMatchObject({ deletedOnly: true }));
});

import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminChatMessageSchema,
  AdminChatService,
  ChatMessageSchema,
  Role,
  UserSummarySchema,
  type DeleteChatMessageRequest,
  type ListChatMessagesRequest,
  type MuteUserRequest,
  type UnmuteUserRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const GAME_ID = "66666666-6666-4666-8666-666666666666";
const hour = 3600 * 1000;

const mk = (
  id: string,
  body: string,
  opts: {
    channel?: string;
    senderId?: string;
    senderRole?: Role;
    deleted?: boolean;
    mutedForMs?: number;
  } = {},
) =>
  create(AdminChatMessageSchema, {
    message: create(ChatMessageSchema, {
      id,
      channel: opts.channel ?? "global",
      sender: create(UserSummarySchema, {
        id: opts.senderId ?? "s1",
        displayName: `Người ${opts.senderId ?? "s1"}`,
        role: opts.senderRole ?? Role.PLAYER,
      }),
      body,
      createdAt: timestampFromDate(new Date("2026-11-27T07:05:00Z")),
    }),
    deletedAt: opts.deleted ? timestampFromDate(new Date()) : undefined,
    deletedBy: opts.deleted
      ? create(UserSummarySchema, { id: "m", displayName: "Mod An" })
      : undefined,
    senderMutedUntil: opts.mutedForMs
      ? timestampFromDate(new Date(Date.now() + opts.mutedForMs))
      : undefined,
  });

function setup(opts: {
  messages?: ReturnType<typeof mk>[];
  role?: Role;
  onList?: (r: ListChatMessagesRequest) => void;
  onDelete?: (r: DeleteChatMessageRequest) => void;
  onMute?: (r: MuteUserRequest) => void;
  onUnmute?: (r: UnmuteUserRequest) => void;
  deleteError?: boolean;
}) {
  const messages = opts.messages ?? [mk("m1", "xin chào")];
  return createTestTransport({
    role: opts.role ?? Role.MODERATOR,
    routes: ({ service }) => {
      service(AdminChatService, {
        listChatMessages: (req) => {
          opts.onList?.(req);
          return {
            messages,
            page: { page: 1, pageSize: 20, total: messages.length },
          };
        },
        deleteChatMessage: (req) => {
          opts.onDelete?.(req);
          if (opts.deleteError) throw new ConnectError("Tin đã bị xoá", Code.FailedPrecondition);
          return {};
        },
        muteUser: (req) => {
          opts.onMute?.(req);
          return { mutedUntil: timestampFromDate(new Date(Date.now() + hour)) };
        },
        unmuteUser: (req) => {
          opts.onUnmute?.(req);
          return {};
        },
      });
    },
  });
}

describe("chat moderation page", () => {
  it("renders rows with channel links and plain-text body", async () => {
    renderAdmin(
      "/admin/chat",
      setup({
        messages: [
          mk("m1", "<i>hi</i>"),
          mk("m2", "trong ván", { channel: `game:${GAME_ID}`, senderId: "s2" }),
        ],
      }),
    );
    const body = await screen.findByText("<i>hi</i>");
    expect(body.querySelector("i")).toBeNull();
    const row2 = screen.getByText("trong ván").closest("tr") as HTMLElement;
    expect(within(row2).getByRole("link", { name: "Ván" })).toHaveAttribute(
      "href",
      `/admin/games/${GAME_ID}`,
    );
    expect(within(row2).getByRole("link", { name: "Người s2" })).toHaveAttribute(
      "href",
      "/admin/users/s2",
    );
    const row1 = body.closest("tr") as HTMLElement;
    expect(within(row1).getByText("Sảnh")).toBeInTheDocument();
    expect(within(row1).getByText("27/11 14:05")).toBeInTheDocument();
  });

  it("sends channel and includeDeleted filters", async () => {
    const lists: ListChatMessagesRequest[] = [];
    renderAdmin("/admin/chat", setup({ onList: (r) => lists.push(r) }));
    await screen.findByText("xin chào");
    expect(lists[0]).toMatchObject({ channel: "", includeDeleted: false });
    fireEvent.click(screen.getByRole("tab", { name: /Sảnh/ }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ channel: "global" }));
    fireEvent.click(screen.getByRole("tab", { name: /Trong ván/ }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ channel: "game" }));
    fireEvent.click(screen.getByLabelText("Gồm tin đã xoá"));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ includeDeleted: true }));
  });

  it("passes the ?user filter", async () => {
    const lists: ListChatMessagesRequest[] = [];
    const id = "77777777-7777-4777-8777-777777777777";
    renderAdmin(`/admin/chat?user=${id}`, setup({ onList: (r) => lists.push(r) }));
    await screen.findByText("xin chào");
    expect(lists[0]).toMatchObject({ userId: id });
    fireEvent.click(screen.getByRole("link", { name: "Bỏ lọc" }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ userId: "" }));
    expect(screen.queryByText("Đang lọc theo người gửi")).toBeNull();
  });

  it("drops an invalid ?user filter", async () => {
    const lists: ListChatMessagesRequest[] = [];
    renderAdmin("/admin/chat?user=abc", setup({ onList: (r) => lists.push(r) }));
    await screen.findByText("xin chào");
    expect(lists[0]).toMatchObject({ userId: "" });
    expect(screen.queryByText("Đang lọc theo người gửi")).toBeNull();
  });

  it("shows deleted status and hides the delete button for deleted rows", async () => {
    renderAdmin("/admin/chat", setup({ messages: [mk("m1", "đã xoá rồi", { deleted: true })] }));
    const row = (await screen.findByText("đã xoá rồi")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Đã xoá bởi Mod An")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Xoá" })).toBeNull();
  });

  it("deletes with messageId and reason", async () => {
    const calls: DeleteChatMessageRequest[] = [];
    renderAdmin("/admin/chat", setup({ onDelete: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Xoá" }));
    const confirm = screen.getByRole("button", { name: "Xác nhận xoá" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Spam" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ messageId: "m1", reason: "Spam" });
  });

  it("shows the server error when delete fails", async () => {
    renderAdmin("/admin/chat", setup({ deleteError: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Xoá" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Spam" } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận xoá" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Tin đã bị xoá");
  });

  it("mutes for the chosen duration in minutes", async () => {
    const calls: MuteUserRequest[] = [];
    renderAdmin("/admin/chat", setup({ onMute: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Cấm chat" }));
    fireEvent.change(screen.getByLabelText("Thời hạn"), { target: { value: "10080" } });
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Lăng mạ" } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận cấm chat" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ userId: "s1", minutes: 10080, reason: "Lăng mạ" });
  });

  it("offers unmute only while muted", async () => {
    const calls: UnmuteUserRequest[] = [];
    renderAdmin(
      "/admin/chat",
      setup({
        messages: [
          mk("m1", "đang bị cấm", { mutedForMs: hour }),
          mk("m2", "bình thường", { senderId: "s2" }),
        ],
        onUnmute: (r) => calls.push(r),
      }),
    );
    const muted = (await screen.findByText("đang bị cấm")).closest("tr") as HTMLElement;
    expect(within(muted).getByText(/Đang cấm chat đến/)).toBeInTheDocument();
    expect(within(muted).queryByRole("button", { name: "Cấm chat" })).toBeNull();
    const normal = screen.getByText("bình thường").closest("tr") as HTMLElement;
    expect(within(normal).queryByRole("button", { name: "Bỏ cấm" })).toBeNull();
    fireEvent.click(within(muted).getByRole("button", { name: "Bỏ cấm" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Nhầm" } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận bỏ cấm" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ userId: "s1", reason: "Nhầm" });
  });

  it("disables muting an admin as a moderator but allows it for an admin", async () => {
    const messages = [mk("m1", "của admin", { senderId: "a1", senderRole: Role.ADMIN })];
    const { unmount } = renderAdmin("/admin/chat", setup({ messages, role: Role.MODERATOR }));
    expect(await screen.findByRole("button", { name: "Cấm chat" })).toBeDisabled();
    unmount();
    renderAdmin(
      "/admin/chat",
      setup({ messages: [mk("m1", "của mod", { senderRole: Role.MODERATOR })], role: Role.ADMIN }),
    );
    expect(await screen.findByRole("button", { name: "Cấm chat" })).toBeEnabled();
  });

  it("lists the Chat nav entry for moderators", async () => {
    renderAdmin("/admin/chat", setup({}));
    expect(await screen.findByRole("link", { name: /Chat/ })).toHaveAttribute(
      "href",
      "/admin/chat",
    );
  });
});

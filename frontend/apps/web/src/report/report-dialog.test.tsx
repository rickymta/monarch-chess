import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  GameService,
  GameStatus,
  GameSchema,
  MeSchema,
  PublicProfileSchema,
  RealtimeService,
  ReportReason,
  ReportService,
  UserSummarySchema,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => vi.stubGlobal("WebSocket", FakeWebSocket));
afterEach(() => vi.unstubAllGlobals());

const meUser = create(UserSummarySchema, { id: "u1", displayName: "An" });
const other = create(UserSummarySchema, { id: "u2", displayName: "Bình" });

function setup(opts: { guest?: boolean; report?: unknown; meId?: string; path?: string } = {}) {
  const reportPlayer = opts.report ?? vi.fn(() => ({ reportId: "r1" }));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (opts.guest) throw new ConnectError("chưa đăng nhập", Code.Unauthenticated);
        return {
          me: create(MeSchema, {
            user: create(UserSummarySchema, { id: opts.meId ?? "u1", displayName: "Tôi" }),
            emailVerified: true,
          }),
        };
      },
      getPublicProfile: (req: { userId: string }) => ({
        profile: create(PublicProfileSchema, {
          user: req.userId === "u1" ? meUser : other,
        }),
      }),
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(ReportService, { reportPlayer } as never);
    service(GameService, {
      getGame: () => ({
        game: create(GameSchema, {
          id: "g1",
          white: meUser,
          black: other,
          status: GameStatus.ACTIVE,
        }),
      }),
    } as never);
  });
  return { reportPlayer, ...renderApp(opts.path ?? "/nguoi-choi/u2", transport) };
}

const openDialog = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Báo cáo" }));
  return screen.findByRole("dialog", { name: /Báo cáo/ });
};

it("submits a report with game id", async () => {
  const { reportPlayer } = setup({ path: "/van/g1" });
  const dialog = await openDialog();
  const send = within(dialog).getByRole("button", { name: "Gửi báo cáo" });
  expect(send).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Gian lận" }));
  expect(send).toBeEnabled();
  fireEvent.change(within(dialog).getByLabelText("Chi tiết (tuỳ chọn)"), {
    target: { value: "dùng engine" },
  });
  expect(within(dialog).getByText("11/1000")).toBeInTheDocument();
  fireEvent.click(send);
  await waitFor(() =>
    expect(reportPlayer).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u2",
        gameId: "g1",
        reason: ReportReason.CHEATING,
        details: "dùng engine",
      }),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("Đã gửi báo cáo. Quản trị viên sẽ xem xét.")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("shows server message on AlreadyExists", async () => {
  const msg = "Bạn đã báo cáo người này, quản trị viên đang xem xét.";
  setup({
    report: vi.fn(() => {
      throw new ConnectError(msg, Code.AlreadyExists);
    }),
  });
  const dialog = await openDialog();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Khác" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Gửi báo cáo" }));
  expect(await within(dialog).findByText(msg)).toBeInTheDocument();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("no report button on own profile", async () => {
  setup({ path: "/nguoi-choi/u1" });
  await screen.findByRole("heading", { name: "An" });
  expect(screen.queryByRole("button", { name: "Báo cáo" })).not.toBeInTheDocument();
});

it("guest report button redirects to login", async () => {
  const { router } = setup({ guest: true });
  fireEvent.click(await screen.findByRole("button", { name: "Báo cáo" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(router.state.location.search).toEqual({ next: "/nguoi-choi/u2" });
});

it("game page: only a seated player sees one report button, on the opponent bar", async () => {
  setup({ path: "/van/g1" });
  const bar = (await screen.findByText("Bình")).closest("div.flex") as HTMLElement;
  expect(
    within(bar.parentElement as HTMLElement).getByRole("button", { name: "Báo cáo" }),
  ).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Báo cáo" })).toHaveLength(1);
});

it("game page: a spectator has no report button", async () => {
  setup({ path: "/van/g1", meId: "u3" });
  await screen.findByText("Bình");
  expect(screen.queryByRole("button", { name: "Báo cáo" })).not.toBeInTheDocument();
});

it("logged-in user reports from the public profile with an empty game id", async () => {
  const { reportPlayer } = setup();
  const dialog = await openDialog();
  fireEvent.click(within(dialog).getByRole("radio", { name: "Lăng mạ, xúc phạm" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Gửi báo cáo" }));
  await waitFor(() =>
    expect(reportPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u2", gameId: "", reason: ReportReason.ABUSE }),
      expect.anything(),
    ),
  );
});

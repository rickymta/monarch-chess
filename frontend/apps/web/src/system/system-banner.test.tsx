import { create, toJson } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  AnnouncementSchema,
  GameService,
  GetSystemStatusResponseSchema,
  MeSchema,
  RealtimeService,
  ServerEventSchema,
  SystemService,
  UserSummarySchema,
} from "@monarch/api";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  emit(ev: ReturnType<typeof create<typeof ServerEventSchema>>) {
    act(() => this.onmessage?.({ data: JSON.stringify(toJson(ServerEventSchema, ev)) }));
  }
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  sessionStorage.clear();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => vi.unstubAllGlobals());

type Status = { maintenance?: boolean; maintenanceMessage?: string; banner?: string };

function setup(initial: Status) {
  let status = initial;
  const getSystemStatus = vi.fn(() => create(GetSystemStatusResponseSchema, status));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({
        me: create(MeSchema, {
          user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
          emailVerified: true,
        }),
      }),
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
    service(GameService, {});
    service(SystemService, {
      getSystemStatus,
    });
  });
  return {
    ...renderApp("/?khu=phong-game", transport),
    getSystemStatus,
    setStatus: (next: Status) => {
      status = next;
    },
  };
}

async function announce(fields: { message?: string; maintenance?: boolean; banner?: string }) {
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  FakeWebSocket.instances[0]!.emit(
    create(ServerEventSchema, {
      topic: "broadcast",
      seq: 1n,
      payload: { case: "announcement", value: create(AnnouncementSchema, fields) },
    }),
  );
}

it("shows banner from GetSystemStatus and hides it after dismiss", async () => {
  setup({ banner: "Giải đấu tối nay" });
  expect(await screen.findByText("Giải đấu tối nay")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Ẩn thông báo" }));
  expect(screen.queryByText("Giải đấu tối nay")).not.toBeInTheDocument();
  await announce({ banner: "Mới" });
  expect(await screen.findByText("Mới")).toBeInTheDocument();
});

it("maintenance announcement shows alert and disables room creation", async () => {
  setup({});
  await screen.findByRole("button", { name: "Tạo phòng" });
  await announce({ maintenance: true, message: "Nâng cấp máy chủ" });
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Hệ thống đang bảo trì");
  expect(alert).toHaveTextContent("Nâng cấp máy chủ");
  expect(alert).toHaveTextContent("Ván đang chơi vẫn tiếp tục.");
  expect(screen.getByRole("button", { name: "Tạo phòng" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Vào phòng" })).toBeDisabled();
  expect(screen.getByText("Đang bảo trì, tạm thời chưa thể bắt đầu ván mới.")).toBeInTheDocument();
});

it("maintenance off clears the alert", async () => {
  const { getSystemStatus, setStatus } = setup({
    maintenance: true,
    maintenanceMessage: "Bảo trì",
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Hệ thống đang bảo trì.");
  expect(screen.getByRole("alert")).toHaveTextContent("Bảo trì. Ván đang chơi vẫn tiếp tục.");
  setStatus({});
  await announce({ maintenance: false });
  await waitFor(() => expect(getSystemStatus).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText("Hệ thống đang bảo trì")).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Tạo phòng" })).toBeEnabled();
});

it("avatar menu closes on Escape and outside click", async () => {
  setup({});
  const toggle = await screen.findByRole("button", { name: "Tài khoản" });
  fireEvent.click(toggle);
  expect(screen.getByRole("link", { name: "Hồ sơ" })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("link", { name: "Hồ sơ" })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole("link", { name: "Hồ sơ" })).toBeInTheDocument();
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole("link", { name: "Hồ sơ" })).not.toBeInTheDocument();
});

it("a season message keeps an active banner and maintenance alert", async () => {
  setup({ maintenance: true, maintenanceMessage: "Nâng cấp", banner: "Giải đấu" });
  expect(await screen.findByText("Giải đấu")).toBeInTheDocument();
  await announce({ message: "Mùa 2 đã bắt đầu." });
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Nâng cấp"));
  expect(screen.getByText("Giải đấu")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Tạo phòng" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Vào phòng" })).toBeDisabled();
  expect(screen.queryByText("Mùa 2 đã bắt đầu.")).not.toBeInTheDocument();
});

it("a season message outside maintenance shows a toast", async () => {
  setup({});
  await screen.findByRole("button", { name: "Tạo phòng" });
  await announce({ message: "Mùa 2 đã bắt đầu." });
  expect(await screen.findByText("Mùa 2 đã bắt đầu.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Tạo phòng" })).toBeEnabled();
});

import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { AccountService, MeSchema, RealtimeService, UserSummarySchema } from "@monarch/api";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";

vi.mock("@/board/use-board-mode", async (orig) => ({
  ...(await orig<typeof import("@/board/use-board-mode")>()),
  hasWebGL: () => true,
}));
// A hall that fails the way a lost WebGL context does.
vi.mock("./hall/lobby-hall", async () => {
  const { useEffect } = await import("react");
  function FailingHall({ onFail }: { onFail(): void }) {
    useEffect(() => onFail(), [onFail]);
    return <div>hall</div>;
  }
  return { default: FailingHall };
});

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  window.localStorage.clear();
  window.localStorage.setItem("monarch.lobbyMode", "3d");
});
afterEach(() => vi.unstubAllGlobals());

it("falls back to 2D on a hall failure without persisting the choice", async () => {
  const me = create(MeSchema, { user: create(UserSummarySchema, { id: "u1", displayName: "An" }) });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me }) });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  renderApp("/", transport);
  // The fallback shows the 2D lobby and the toggle offers 3D again.
  expect(await screen.findByRole("button", { name: "Sảnh 3D" })).toBeTruthy();
  expect(window.localStorage.getItem("monarch.lobbyMode")).toBe("3d");
  fireEvent.click(screen.getByRole("button", { name: "Sảnh 3D" }));
  expect(window.localStorage.getItem("monarch.lobbyMode")).toBe("3d");
});

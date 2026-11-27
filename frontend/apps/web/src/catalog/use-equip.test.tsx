import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { AccountService, CatalogItemSchema, CatalogKind, LoadoutSchema } from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast";
import { FIELD, useEquip } from "./use-equip";

const loadout = create(LoadoutSchema, {
  pieces3d: "p3",
  pieces2d: "p2",
  board: "b",
  chatFrame: "chat-frame-gilded",
  nameplate: "nameplate-royal",
});

function setup() {
  const setLoadout = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { setLoadout } as never);
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
  return { setLoadout, wrapper };
}

it("maps the two new kinds", () => {
  expect(FIELD[CatalogKind.CHAT_FRAME]).toBe("chatFrame");
  expect(FIELD[CatalogKind.NAMEPLATE]).toBe("nameplate");
});

it("sends all five slots, so equipping one never wipes the others", async () => {
  const { setLoadout, wrapper } = setup();
  const { result } = renderHook(() => useEquip(loadout), { wrapper });
  result.current.equip(
    create(CatalogItemSchema, { id: "chat-frame-jade", kind: CatalogKind.CHAT_FRAME }),
  );
  await waitFor(() => expect(setLoadout).toHaveBeenCalled());
  const req = (setLoadout.mock.calls as unknown as [{ loadout: Record<string, string> }][])[0]![0];
  expect(req.loadout).toMatchObject({
    pieces3d: "p3",
    pieces2d: "p2",
    board: "b",
    chatFrame: "chat-frame-jade",
    nameplate: "nameplate-royal",
  });
});

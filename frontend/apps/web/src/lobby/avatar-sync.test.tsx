import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import {
  AccountService,
  MeSchema,
  SetAppearanceResponseSchema,
  UserSummarySchema,
  type AvatarAppearance,
} from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  DEFAULT_LOOK,
  lookFromProto,
  lookToProto,
  loadLook,
  resetLookCache,
  resetLookSync,
  saveLook,
  useAvatarLook,
  type AvatarLook,
} from "./avatar";

const NU: AvatarLook = { ...DEFAULT_LOOK, body: "nu", outfit: "hoang-gia" };
const SPORT: AvatarLook = { ...DEFAULT_LOOK, outfit: "the-thao" };

function setup(opts: { serverLook?: AvatarLook; failSet?: boolean; deferSet?: boolean } = {}) {
  let release: (() => void) | undefined;
  const setAppearance = vi.fn(async (req: { appearance?: AvatarAppearance }) => {
    if (opts.deferSet) await new Promise<void>((r) => (release = r));
    if (opts.failSet) throw new Error("boom");
    return create(SetAppearanceResponseSchema, {
      me: create(MeSchema, {
        user: create(UserSummarySchema, { id: "u1" }),
        appearance: req.appearance,
      }),
    });
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({
        me: create(MeSchema, {
          user: create(UserSummarySchema, { id: "u1" }),
          appearance: opts.serverLook ? lookToProto(opts.serverLook) : undefined,
        }),
      }),
      setAppearance,
    } as never);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </TransportProvider>
  );
  const view = renderHook(() => useAvatarLook("u1"), { wrapper });
  return { ...view, setAppearance, queryClient, release: () => release?.() };
}

beforeEach(() => {
  window.localStorage.clear();
  resetLookCache();
  resetLookSync();
});

it("round-trips a look through the proto message", () => {
  expect(lookFromProto(lookToProto(NU))).toEqual(NU);
  expect(lookFromProto(undefined)).toBeUndefined();
});

it("falls back field by field for unknown proto values", () => {
  const a = lookToProto(NU);
  a.outfit = "removed";
  expect(lookFromProto(a)).toEqual({ ...NU, outfit: DEFAULT_LOOK.outfit });
});

it("copies the server look over the local one when nothing is pending", async () => {
  saveLook("u1", SPORT);
  const { result, setAppearance } = setup({ serverLook: NU });
  await waitFor(() => expect(result.current[0]).toEqual(NU));
  expect(loadLook("u1")).toEqual(NU);
  expect(window.localStorage.getItem("monarch.lobbyAvatar.u1")).toContain('"nu"');
  expect(setAppearance).not.toHaveBeenCalled();
});

it("does not overwrite a pending write with a stale me", async () => {
  const { result, setAppearance, release } = setup({ serverLook: NU, deferSet: true });
  await waitFor(() => expect(result.current[0]).toEqual(NU));
  act(() => result.current[1](SPORT));
  expect(result.current[0]).toEqual(SPORT);
  await waitFor(() => expect(setAppearance).toHaveBeenCalledTimes(1));
  // A refetch of `me` with the old server value arrives while the write is in flight.
  release();
  await waitFor(() => expect(result.current[2].isSaving).toBe(false));
  expect(result.current[0]).toEqual(SPORT);
});

it("keeps the local look and reports an error when the save fails", async () => {
  const { result } = setup({ serverLook: NU, failSet: true });
  await waitFor(() => expect(result.current[0]).toEqual(NU));
  act(() => result.current[1](SPORT));
  await waitFor(() => expect(result.current[2].isError).toBe(true));
  expect(result.current[0]).toEqual(SPORT);
});

it("pushes a stored look once when the server has none", async () => {
  saveLook("u1", NU);
  const { result, setAppearance, rerender } = setup();
  await waitFor(() => expect(setAppearance).toHaveBeenCalledTimes(1));
  expect(setAppearance.mock.calls[0]?.[0].appearance).toMatchObject({
    body: "nu",
    outfit: "hoang-gia",
  });
  rerender();
  await waitFor(() => expect(result.current[2].isSaving).toBe(false));
  expect(setAppearance).toHaveBeenCalledTimes(1);
});

it("does not call the server when nothing is stored", async () => {
  const { result, setAppearance } = setup();
  await waitFor(() => expect(result.current[0]).toEqual(DEFAULT_LOOK));
  await new Promise((r) => setTimeout(r, 30));
  expect(setAppearance).not.toHaveBeenCalled();
});

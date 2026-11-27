import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import {
  AccountService,
  MeSchema,
  SetAppearanceResponseSchema,
  UserSummarySchema,
  type AvatarAppearance,
  type GetMeResponse,
} from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { queryKeys } from "@/lib/query-keys";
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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const meOf = (look?: AvatarLook) =>
  create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1" }),
    appearance: look ? lookToProto(look) : undefined,
  });

/** Router transport whose setAppearance (and optionally getMe) calls are held until released. */
function setup(
  opts: { serverLook?: AvatarLook; failSet?: boolean; deferSet?: boolean; deferMe?: boolean } = {},
) {
  const setCalls: { req: AvatarAppearance | undefined; d: Deferred<void> }[] = [];
  const meCalls: Deferred<void>[] = [];
  const setAppearance = vi.fn(async (req: { appearance?: AvatarAppearance }) => {
    const d = deferred<void>();
    setCalls.push({ req: req.appearance, d });
    if (opts.deferSet) await d.promise;
    if (opts.failSet) throw new Error("boom");
    return create(SetAppearanceResponseSchema, {
      me: create(MeSchema, {
        user: create(UserSummarySchema, { id: "u1" }),
        appearance: req.appearance,
      }),
    });
  });
  let serverMe = opts.serverLook;
  let signedOut = false;
  const getMe = vi.fn(async () => {
    if (signedOut) throw new ConnectError("no session", Code.Unauthenticated);
    const snapshot = serverMe; // the value as of when the request was made
    if (opts.deferMe && getMe.mock.calls.length > 1) {
      const d = deferred<void>();
      meCalls.push(d);
      await d.promise;
    }
    return { me: meOf(snapshot) };
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe, setAppearance } as never);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </TransportProvider>
  );
  const view = renderHook(() => useAvatarLook("u1"), { wrapper });
  const second = () => renderHook(() => useAvatarLook("u1"), { wrapper });
  const meKey = () => queryKeys.me(transport);
  const cachedLook = () =>
    lookFromProto(queryClient.getQueryData<GetMeResponse>(meKey())?.me?.appearance);
  return {
    ...view,
    second,
    setAppearance,
    getMe,
    setCalls,
    meCalls,
    queryClient,
    meKey,
    cachedLook,
    signOut: async () => {
      signedOut = true;
      await act(() => queryClient.resetQueries({ queryKey: queryKeys.me(transport) }));
    },
    setServerMe: (l: AvatarLook) => (serverMe = l),
    release: (i = setCalls.length - 1) => setCalls[i]?.d.resolve(),
  };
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
  release();
  await waitFor(() => expect(result.current[2].isSaving).toBe(false));
  expect(result.current[0]).toEqual(SPORT);
});

it("coalesces two quick sets into at most two requests and ends on the last choice", async () => {
  const t = setup({ serverLook: NU, deferSet: true });
  const { result } = t;
  await waitFor(() => expect(result.current[0]).toEqual(NU));
  act(() => result.current[1](SPORT));
  act(() => result.current[1](NU));
  act(() => result.current[1](DEFAULT_LOOK));
  await waitFor(() => expect(t.setCalls).toHaveLength(1));
  expect(result.current[0]).toEqual(DEFAULT_LOOK);
  await act(async () => t.release(0));
  await waitFor(() => expect(t.setCalls).toHaveLength(2));
  await act(async () => t.release(1));
  await waitFor(() => expect(result.current[2].isSaving).toBe(false));
  expect(t.setAppearance).toHaveBeenCalledTimes(2);
  expect(lookFromProto(t.setCalls[0]?.req)).toEqual(SPORT);
  expect(lookFromProto(t.setCalls[1]?.req)).toEqual(DEFAULT_LOOK);
  expect(t.cachedLook()).toEqual(DEFAULT_LOOK);
  expect(result.current[0]).toEqual(DEFAULT_LOOK);
  // Nothing is pending any more: a newer server look is adopted again.
  t.setServerMe(NU);
  await act(() => t.queryClient.invalidateQueries({ queryKey: t.meKey() }));
  await waitFor(() => expect(result.current[0]).toEqual(NU));
});

it("completes a save and updates the me cache after the hook unmounted", async () => {
  const t = setup({ serverLook: NU, deferSet: true });
  await waitFor(() => expect(t.result.current[0]).toEqual(NU));
  act(() => t.result.current[1](SPORT));
  await waitFor(() => expect(t.setCalls).toHaveLength(1));
  t.unmount();
  await act(async () => t.release(0));
  await waitFor(() => expect(t.cachedLook()).toEqual(SPORT));
  // The writer is idle again: a new mount can save.
  const again = t.second();
  act(() => again.result.current[1](NU));
  await waitFor(() => expect(t.setCalls).toHaveLength(2));
  await act(async () => t.release(1));
  await waitFor(() => expect(t.cachedLook()).toEqual(NU));
});

it("is not reverted by a me refetch that started during the save", async () => {
  const t = setup({ serverLook: NU, deferSet: true, deferMe: true });
  await waitFor(() => expect(t.result.current[0]).toEqual(NU));
  act(() => t.result.current[1](SPORT));
  await waitFor(() => expect(t.setCalls).toHaveLength(1));
  // A realtime event invalidates me: the refetch starts now and returns the old value later.
  act(() => void t.queryClient.invalidateQueries({ queryKey: t.meKey() }));
  await waitFor(() => expect(t.meCalls).toHaveLength(1));
  await act(async () => t.release(0));
  await waitFor(() => expect(t.cachedLook()).toEqual(SPORT));
  await act(async () => t.meCalls[0]?.resolve());
  await waitFor(() => expect(t.result.current[2].isSaving).toBe(false));
  expect(t.cachedLook()).toEqual(SPORT);
  expect(t.result.current[0]).toEqual(SPORT);
});

it("does not write me back when the session ended during the save", async () => {
  const t = setup({ serverLook: NU, deferSet: true });
  await waitFor(() => expect(t.result.current[0]).toEqual(NU));
  act(() => t.result.current[1](SPORT));
  await waitFor(() => expect(t.setCalls).toHaveLength(1));
  // Sign-out: the me query is reset to a guest.
  await t.signOut();
  await act(async () => t.release(0));
  await waitFor(() => expect(t.result.current[2].isSaving).toBe(false));
  expect(t.queryClient.getQueryData(t.meKey())).toBeUndefined();
});

it("keeps the local look, does not adopt the server look and reports the error to every caller", async () => {
  const t = setup({ serverLook: NU, failSet: true });
  const { result } = t;
  await waitFor(() => expect(result.current[0]).toEqual(NU));
  const other = t.second();
  act(() => result.current[1](SPORT));
  await waitFor(() => expect(result.current[2].isError).toBe(true));
  await waitFor(() => expect(other.result.current[2].isError).toBe(true));
  expect(result.current[0]).toEqual(SPORT);
  // The failure invalidated me: the refetch returns the old server look, which is not adopted.
  await waitFor(() => expect(t.getMe.mock.calls.length).toBeGreaterThan(1));
  await new Promise((r) => setTimeout(r, 30));
  expect(result.current[0]).toEqual(SPORT);
  expect(other.result.current[0]).toEqual(SPORT);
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

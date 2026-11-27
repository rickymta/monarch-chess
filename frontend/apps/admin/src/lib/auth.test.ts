import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { createQueryOptions } from "@connectrpc/connect-query";
import { AccountService, GetMeResponseSchema } from "@monarch/api";
import { QueryClient } from "@tanstack/react-query";
import { requireAuth } from "./auth";

function setup(getMe: () => Promise<unknown> | unknown) {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: getMe as never });
  });
  return { transport, queryClient: new QueryClient() };
}

const slowMe = async () => {
  await new Promise((r) => setTimeout(r, 50));
  return create(GetMeResponseSchema, {});
};

it("still resolves when the in-flight getMe is cancelled (observer remount)", async () => {
  const ctx = setup(slowMe);
  const guard = requireAuth(ctx);
  await new Promise((r) => setTimeout(r, 10));
  const { queryKey } = createQueryOptions(
    AccountService.method.getMe,
    {},
    { transport: ctx.transport },
  );
  await ctx.queryClient.cancelQueries({ queryKey });
  await expect(guard).resolves.toBeUndefined();
});

it("redirects guests and surfaces other errors", async () => {
  const guest = setup(() => {
    throw new ConnectError("x", Code.Unauthenticated);
  });
  await expect(requireAuth(guest)).rejects.toMatchObject({ options: { to: "/login" } });
  const broken = setup(() => {
    throw new ConnectError("boom", Code.Internal);
  });
  await expect(requireAuth(broken)).rejects.toBeInstanceOf(ConnectError);
});

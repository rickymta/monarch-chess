import type { Transport } from "@connectrpc/connect";
import { createConnectQueryKey } from "@connectrpc/connect-query";
import { AccountService, GameService, ShopService, SystemService } from "@monarch/api";
import type { QueryKey } from "@tanstack/react-query";

/** The one place that builds cache keys shared between hooks, the realtime provider and pages. */
export const queryKeys = {
  me: (transport: Transport) =>
    createConnectQueryKey({
      schema: AccountService.method.getMe,
      input: {},
      transport,
      cardinality: "finite",
    }),
  /** One game, or every cached game when `gameId` is omitted (a prefix for invalidation). */
  game: (transport: Transport, gameId?: string) =>
    gameId === undefined
      ? createConnectQueryKey({
          schema: GameService.method.getGame,
          transport,
          cardinality: undefined,
        })
      : createConnectQueryKey({
          schema: GameService.method.getGame,
          input: { gameId },
          transport,
          cardinality: "finite",
        }),
  systemStatus: (transport: Transport) =>
    createConnectQueryKey({
      schema: SystemService.method.getSystemStatus,
      input: {},
      transport,
      cardinality: "finite",
    }),
  catalog: (transport: Transport) =>
    createConnectQueryKey({
      schema: ShopService.method.listCatalog,
      input: {},
      transport,
      cardinality: "finite",
    }),
};

type RpcMethod = { name: string; parent: { typeName: string } };

/** Whether `key` is a connect-query key for `method` (any input, any transport). */
export function isMethodKey(key: QueryKey, method: RpcMethod): boolean {
  if (key[0] !== "connect-query") return false;
  const props = key[1] as { serviceName?: string; methodName?: string } | undefined;
  return props?.serviceName === method.parent.typeName && props.methodName === method.name;
}

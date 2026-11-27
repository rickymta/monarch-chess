import { createConnectQueryKey } from "@connectrpc/connect-query";
import { AdminUserService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

/** Refreshes the user profile and the user list after a moderation action. */
export function useInvalidateUsers() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: createConnectQueryKey({
            schema: AdminUserService.method.getUser,
            cardinality: undefined,
          }),
        }),
        queryClient.invalidateQueries({
          queryKey: createConnectQueryKey({
            schema: AdminUserService.method.listUsers,
            cardinality: undefined,
          }),
        }),
      ]),
    [queryClient],
  );
}

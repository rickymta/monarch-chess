import { create } from "@bufbuild/protobuf";
import { useMutation, useTransport } from "@connectrpc/connect-query";
import {
  AccountService,
  CatalogKind,
  GetMeResponseSchema,
  type CatalogItem,
  type Loadout,
} from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/toast";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";

export type LoadoutField = "pieces3d" | "pieces2d" | "board" | "chatFrame" | "nameplate";
export const FIELD: Record<number, LoadoutField> = {
  [CatalogKind.PIECES_3D]: "pieces3d",
  [CatalogKind.PIECES_2D]: "pieces2d",
  [CatalogKind.BOARD]: "board",
  [CatalogKind.CHAT_FRAME]: "chatFrame",
  [CatalogKind.NAMEPLATE]: "nameplate",
};

/** Whether `item` is the one currently equipped for its kind. */
export function isEquipped(loadout: Loadout | undefined, item: CatalogItem): boolean {
  const field = FIELD[item.kind];
  return !!loadout && !!field && loadout[field] === item.id;
}

/** Equip an owned item: saves the loadout, refreshes the `me` cache and toasts the outcome. */
export function useEquip(loadout: Loadout | undefined) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const save = useMutation(AccountService.method.setLoadout, {
    // An in-flight `me` refetch must not land after the response and undo the equip.
    onMutate: () => queryClient.cancelQueries({ queryKey: queryKeys.me(transport) }),
    onSuccess: (res) => {
      if (res.me) {
        queryClient.setQueryData(
          queryKeys.me(transport),
          create(GetMeResponseSchema, { me: res.me }),
        );
      }
      toast.success("Đã đổi bộ đang dùng");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const equip = (item: CatalogItem) => {
    const field = FIELD[item.kind];
    if (!loadout || !field || loadout[field] === item.id) return;
    save.mutate({
      loadout: {
        pieces3d: loadout.pieces3d,
        pieces2d: loadout.pieces2d,
        board: loadout.board,
        chatFrame: loadout.chatFrame,
        nameplate: loadout.nameplate,
        [field]: item.id,
      },
    });
  };
  return { equip, isPending: save.isPending };
}

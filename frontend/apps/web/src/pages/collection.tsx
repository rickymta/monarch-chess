import { create } from "@bufbuild/protobuf";
import { useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import {
  AccountService,
  CatalogKind,
  GetMeResponseSchema,
  ShopService,
  type CatalogItem,
  type Loadout,
} from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { BoardSwitch } from "@/board/board-switch";
import { useBoardController } from "@/board/use-board-controller";
import { useBoardMode } from "@/board/use-board-mode";
import { useBoardTheme } from "@/catalog/assets";
import { ItemPreview } from "@/catalog/item-preview";
import { itemsOfKind, KIND_TABS } from "@/catalog/use-catalog";
import { useToast } from "@/components/toast";
import { Card, CardTitle } from "@/components/ui/card";
import { BoardRenderer } from "@/game/board-view";
import { START_FEN } from "@/game/use-game";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

type Field = "pieces3d" | "pieces2d" | "board";
const FIELD: Record<number, Field> = {
  [CatalogKind.PIECES_3D]: "pieces3d",
  [CatalogKind.PIECES_2D]: "pieces2d",
  [CatalogKind.BOARD]: "board",
};

const noMove = () => {};

function PreviewBoard({ loadout }: { loadout: Loadout }) {
  const theme = useBoardTheme(loadout.board);
  const { view } = useBoardController({ fen: START_FEN, canMove: false, onMove: noMove });
  const boardMode = useBoardMode();
  return (
    <div className="mx-auto w-full max-w-sm space-y-2">
      {theme ? (
        <BoardRenderer
          mode={boardMode.mode}
          {...view}
          theme={theme}
          whiteSet2d={loadout.pieces2d}
          blackSet2d={loadout.pieces2d}
          whiteSet3d={loadout.pieces3d}
          blackSet3d={loadout.pieces3d}
        />
      ) : (
        <div
          role="status"
          aria-label="Đang tải bàn cờ"
          className="aspect-square animate-pulse bg-card"
        />
      )}
      <div className="flex justify-end">
        <BoardSwitch {...boardMode} />
      </div>
    </div>
  );
}

export function CollectionPage() {
  const { me } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const catalog = useQuery(ShopService.method.listCatalog, {});
  const save = useMutation(AccountService.method.setLoadout, {
    onSuccess: (res) => {
      if (res.me) {
        queryClient.setQueryData(
          queryKeys.me(transport),
          create(GetMeResponseSchema, { me: res.me }),
        );
      }
      toast.show("Đã đổi bộ đang dùng", "success");
    },
    onError: (e) => toast.show(errorMessage(e), "error"),
  });

  const loadout = me?.loadout;
  const choose = (item: CatalogItem) => {
    const field = FIELD[item.kind];
    if (!loadout || !field || loadout[field] === item.id) return;
    save.mutate({
      loadout: {
        pieces3d: loadout.pieces3d,
        pieces2d: loadout.pieces2d,
        board: loadout.board,
        [field]: item.id,
      },
    });
  };
  const owned = (catalog.data?.items ?? []).filter((i) => i.owned);

  return (
    <div className="space-y-4">
      <h1 className="font-heading text-xl text-primary">Bộ sưu tập</h1>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,24rem)_1fr]">
        <Card className="self-start">
          <CardTitle>Xem trước</CardTitle>
          {loadout ? <PreviewBoard loadout={loadout} /> : null}
        </Card>
        <div className="space-y-5">
          {catalog.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(catalog.error)}
            </p>
          ) : catalog.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Đang tải bộ sưu tập
            </p>
          ) : null}
          {catalog.isSuccess &&
            KIND_TABS.map((t) => {
              const list = itemsOfKind(owned, t.kind);
              const field = FIELD[t.kind]!;
              return (
                <section key={t.kind} aria-label={t.label}>
                  <h2 className="mb-2 font-heading text-base text-primary">{t.label}</h2>
                  {list.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Chưa có vật phẩm nào.</p>
                  ) : (
                    <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
                      {list.map((i) => {
                        const active = loadout?.[field] === i.id;
                        return (
                          <li key={i.id}>
                            <button
                              type="button"
                              aria-pressed={active}
                              disabled={save.isPending}
                              onClick={() => choose(i)}
                              className={cn(
                                "flex w-full flex-col gap-2 rounded-lg border-2 bg-card p-3 text-left disabled:opacity-60",
                                active ? "border-primary" : "border-border hover:border-primary/50",
                              )}
                            >
                              <ItemPreview item={i} />
                              <span className="truncate text-sm font-semibold">{i.name}</span>
                              <span className="text-xs text-muted-foreground">
                                {active ? "Đang dùng" : "Chọn"}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
        </div>
      </div>
    </div>
  );
}

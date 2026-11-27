import { useQuery } from "@connectrpc/connect-query";
import { ShopService, type CatalogItem } from "@monarch/api";
import { useLocalBoardMode } from "@/board/use-board-mode";
import { ItemPreview } from "@/catalog/item-preview";
import { previewModeFor } from "@/catalog/preview-mode";
import { LoadoutPreview } from "@/catalog/loadout-preview";
import { FIELD, useEquip } from "@/catalog/use-equip";
import { itemsOfKind, KIND_TABS } from "@/catalog/use-catalog";
import { Card, CardTitle } from "@/components/ui/card";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

export function CollectionPage() {
  const { me } = useMe();
  const catalog = useQuery(ShopService.method.listCatalog, {});
  const loadout = me?.loadout;
  const { equip, isPending } = useEquip(loadout);
  // The preview's 2D/3D mode is local state: picking items or flipping the switch here
  // never overwrites the stored 2D/3D preference used by the game board.
  const previewMode = useLocalBoardMode();
  const choose = (item: CatalogItem) => {
    // A 3D set looks identical in 2D, so show it in 3D (and a 2D set in 2D).
    const m = previewModeFor(item.kind);
    if (m) previewMode.setMode(m);
    equip(item);
  };
  const owned = (catalog.data?.items ?? []).filter((i) => i.owned);

  return (
    <div className="space-y-4">
      <h1 className="font-heading text-xl text-primary">Bộ sưu tập</h1>
      <p className="text-sm text-muted-foreground">
        Bộ đang dùng là mẫu mặc định của bạn: quân của bạn (cả 2D và 3D) hiển thị bằng bộ này cho
        đối thủ và khán giả; bàn cờ được dùng khi bạn cầm quân trắng. Đổi giữa ván sẽ áp dụng từ ván
        sau.
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,24rem)_1fr]">
        <Card className="self-start">
          <CardTitle>Xem trước</CardTitle>
          {loadout ? <LoadoutPreview loadout={loadout} {...previewMode} /> : null}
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
                              disabled={isPending}
                              onClick={() => choose(i)}
                              className={cn(
                                "flex w-full flex-col gap-2 rounded-lg border-2 bg-card p-3 text-left disabled:opacity-60",
                                active ? "border-primary" : "border-border hover:border-primary/50",
                              )}
                            >
                              <ItemPreview item={i} />
                              <span className="truncate text-sm font-semibold" title={i.name}>
                                {i.name}
                              </span>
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

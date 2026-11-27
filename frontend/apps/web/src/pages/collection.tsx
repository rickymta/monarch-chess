import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { useQuery } from "@connectrpc/connect-query";
import { ShopService, type CatalogItem } from "@monarch/api";
import { useLocalBoardMode } from "@/board/use-board-mode";
import { ItemPreview } from "@/catalog/item-preview";
import { previewModeFor } from "@/catalog/preview-mode";
import { LoadoutPreview } from "@/catalog/loadout-preview";
import { FIELD, useEquip } from "@/catalog/use-equip";
import { itemsOfKind, KIND_TABS } from "@/catalog/use-catalog";
import { Card, CardTitle } from "@/components/ui/card";
import type { Loadout } from "@monarch/api";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/shop/use-media-query";
import { useWheelGuard, ZoomHint } from "@/shop/wheel-guard";

/** Board preview of the loadout in use; plain wheel scrolls the page, Ctrl/Cmd+wheel zooms. */
function PreviewPanel({
  loadout,
  mode,
}: {
  loadout: Loadout;
  mode: ReturnType<typeof useLocalBoardMode>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { hint } = useWheelGuard(ref);
  // The guard binds only while the board is 3D; in 2D the wheel is left alone.
  const is3d = mode.mode === "3d";
  return (
    <div ref={is3d ? ref : undefined} className="relative">
      <LoadoutPreview loadout={loadout} {...mode} />
      {is3d ? <ZoomHint show={hint} /> : null}
    </div>
  );
}

export function CollectionPage() {
  const desktop = useMediaQuery("(min-width: 1024px)");
  const [previewOpen, setPreviewOpen] = useState(false);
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
        {desktop ? (
          <Card className="self-start lg:sticky lg:top-20">
            <CardTitle>Xem trước</CardTitle>
            {loadout ? <PreviewPanel loadout={loadout} mode={previewMode} /> : null}
          </Card>
        ) : loadout ? (
          <Card className="self-start">
            <button
              type="button"
              aria-expanded={previewOpen}
              onClick={() => setPreviewOpen((o) => !o)}
              className="flex w-full items-center justify-between gap-2 text-left font-heading text-base text-primary focus-visible:outline-2 focus-visible:outline-primary"
            >
              Xem trước bộ đang dùng
              <ChevronDown
                aria-hidden
                className={cn(
                  "size-5 transition-transform motion-reduce:transition-none",
                  previewOpen && "rotate-180",
                )}
              />
            </button>
            {previewOpen ? (
              <div className="mt-3">
                <PreviewPanel loadout={loadout} mode={previewMode} />
              </div>
            ) : null}
          </Card>
        ) : null}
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

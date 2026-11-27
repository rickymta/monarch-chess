import { useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import { CatalogKind, ShopService, type CatalogItem } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ItemPreview } from "@/catalog/item-preview";
import { isEquipped, useEquip } from "@/catalog/use-equip";
import { itemsOfKind, KIND_TABS } from "@/catalog/use-catalog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Tabs } from "@/components/ui/tabs";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { ItemAction, statusLabel } from "@/shop/item-action";
import { ShowroomStage } from "@/shop/showroom-stage";
import { useMediaQuery } from "@/shop/use-media-query";
import "@/shop/shop.css";

type ActionProps = Omit<ComponentProps<typeof ItemAction>, "item" | "scope">;
type Filter = "all" | "missing" | "owned";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Tất cả" },
  { value: "missing", label: "Chưa có" },
  { value: "owned", label: "Đã có" },
];

function ItemCard({
  item,
  desktop,
  viewing,
  onSelect,
  ...action
}: ActionProps & {
  item: CatalogItem;
  desktop: boolean;
  viewing: boolean;
  onSelect(item: CatalogItem): void;
}) {
  // The action row already says "Đang dùng" / "Mặc định" / reward-only; only "Đã có" adds news.
  const state = statusLabel(item, action.loadout, action.guest);
  const owned = state === "Đã có";
  const suffix = state === "Đã có" || state === "Đang dùng" ? `, ${state.toLowerCase()}` : "";
  return (
    <li>
      <article
        className={cn(
          "shop-card flex h-full flex-col gap-2 rounded-lg border-2 bg-card p-2",
          viewing ? "border-primary" : "border-border",
        )}
      >
        <button
          type="button"
          aria-label={`Xem trước ${item.name}${suffix}`}
          {...(desktop ? { "aria-pressed": viewing } : { "aria-haspopup": "dialog" as const })}
          onClick={() => onSelect(item)}
          className="flex min-w-0 flex-col gap-2 rounded-md p-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="relative block">
            <ItemPreview item={item} />
            {owned ? (
              <span className="absolute top-1.5 left-1.5 rounded-full border border-primary/60 bg-black/70 px-2 py-0.5 text-[0.7rem] font-semibold text-primary">
                Đã có
              </span>
            ) : null}
          </span>
          <span className="truncate text-sm font-semibold" title={item.name}>
            {item.name}
          </span>
        </button>
        <div data-testid="card-action" className="mt-auto px-1 pb-1">
          <ItemAction item={item} scope="card" {...action} />
        </div>
      </article>
    </li>
  );
}

/** State text for the stage header; buyable items show no price here (the action row has it). */
function stageStatus(item: CatalogItem, a: ActionProps): string | undefined {
  if (item.owned || item.rewardOnly || (a.guest && item.isDefault)) {
    return statusLabel(item, a.loadout, a.guest);
  }
  return undefined;
}

export function ShopPage() {
  const { me, isGuest } = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const desktop = useMediaQuery("(min-width: 1024px)");
  const [kind, setKind] = useState(CatalogKind.PIECES_3D);
  const [filter, setFilter] = useState<Filter>("all");
  const [pending, setPending] = useState<CatalogItem>();
  const [viewId, setViewId] = useState<string>();
  const [dialogId, setDialogId] = useState<string>();
  const focusAfterEquip = useRef<string | undefined>(undefined);
  const catalog = useQuery(ShopService.method.listCatalog, {});
  const { equip, isPending: equipping } = useEquip(me?.loadout);
  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.catalog(transport) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.me(transport) });
  };
  const buy = useMutation(ShopService.method.buy, {
    onSuccess: (res) => {
      const free = res.item?.price === 0n;
      setPending(undefined);
      invalidateAll();
      toast.show(`${free ? "Đã nhận" : "Đã mua"} ${res.item?.name ?? ""}`.trim(), "success");
    },
    onError: (e) => {
      setPending(undefined);
      toast.show(errorMessage(e), "error");
    },
  });

  const onBuy = (item: CatalogItem) => {
    if (isGuest) {
      void navigate({ to: "/dang-nhap", search: { next: "/cua-hang" } });
      return;
    }
    setDialogId(undefined);
    setPending(item);
  };
  // Resizing from the mobile dialog to desktop: carry the item over to the stage.
  if (desktop && dialogId) {
    setViewId(dialogId);
    setDialogId(undefined);
  }
  const allItems = catalog.data?.items ?? [];
  const ofKind = itemsOfKind(allItems, kind);
  const shown = ofKind.filter(
    (i) => isGuest || filter === "all" || (filter === "owned") === i.owned,
  );
  // Default stage item: the one in use for this kind, else the first.
  const viewing =
    shown.find((i) => i.id === viewId) ?? shown.find((i) => isEquipped(me?.loadout, i)) ?? shown[0];
  const dialogItem = allItems.find((i) => i.id === dialogId);
  const actionProps: ActionProps = {
    points: me?.points,
    guest: isGuest,
    loadout: me?.loadout,
    equipping,
    focusAfterEquip,
    onBuy,
    onEquip: equip,
  };
  const stageActions = (item: CatalogItem, extra?: ReactNode) => (
    <>
      <ItemAction item={item} scope="dialog" {...actionProps} />
      {extra}
    </>
  );
  const onSelect = (item: CatalogItem) => (desktop ? setViewId(item.id) : setDialogId(item.id));
  const tabLabel = (t: { kind: CatalogKind; label: string }) =>
    `${t.label} (${itemsOfKind(allItems, t.kind).length})`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-heading text-xl text-primary">Cửa hàng</h1>
          <p className="text-xs text-muted-foreground">Phòng trưng bày</p>
        </div>
        {me ? (
          <span className="rounded-full border border-border bg-card px-3 py-1 text-sm">
            Điểm: {me.points.toString()}
          </span>
        ) : null}
      </div>
      {isGuest ? (
        <p className="text-sm text-muted-foreground">
          {/* One link text, so it never reads as a second "Đăng nhập" beside the header's. */}
          <Link to="/dang-nhap" search={{ next: "/cua-hang" }} className="text-primary underline">
            Đăng nhập để mua và trang bị
          </Link>
        </p>
      ) : null}
      <Tabs
        label="Loại vật phẩm"
        value={String(kind)}
        options={KIND_TABS.map((t) => ({ value: String(t.kind), label: tabLabel(t) }))}
        onChange={(v) => setKind(Number(v) as CatalogKind)}
      >
        {isGuest ? null : (
          <div role="group" aria-label="Lọc vật phẩm" className="mb-3 flex gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  "h-8 rounded-full border px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-primary",
                  filter === f.value
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border hover:bg-white/5",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
        {catalog.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(catalog.error)}
          </p>
        ) : catalog.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            Đang tải cửa hàng
          </p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có vật phẩm nào.</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            {desktop && viewing ? (
              <div className="lg:sticky lg:top-20 lg:self-start">
                <ShowroomStage
                  item={viewing}
                  allItems={allItems}
                  loadout={me?.loadout}
                  status={stageStatus(viewing, actionProps)}
                  actions={stageActions(viewing)}
                />
              </div>
            ) : null}
            <ul className="grid grid-cols-2 content-start gap-3 md:grid-cols-3 lg:grid-cols-2">
              {shown.map((i) => (
                <ItemCard
                  key={i.id}
                  item={i}
                  desktop={desktop}
                  viewing={desktop && viewing?.id === i.id}
                  onSelect={onSelect}
                  {...actionProps}
                />
              ))}
            </ul>
          </div>
        )}
      </Tabs>
      <Dialog
        open={!desktop && !!dialogItem}
        title={`Xem trước ${dialogItem?.name ?? ""}`}
        className="max-w-2xl"
        onClose={() => setDialogId(undefined)}
      >
        {dialogItem ? (
          <ShowroomStage
            item={dialogItem}
            allItems={allItems}
            loadout={me?.loadout}
            status={stageStatus(dialogItem, actionProps)}
            className="border-0 p-0"
            hideTitle
            actions={stageActions(
              dialogItem,
              <Button data-autofocus variant="ghost" onClick={() => setDialogId(undefined)}>
                Đóng
              </Button>,
            )}
          />
        ) : null}
      </Dialog>
      <Dialog
        open={!!pending}
        title={pending?.price === 0n ? "Xác nhận nhận" : "Xác nhận mua"}
        onClose={() => setPending(undefined)}
      >
        <p className="mb-4 text-sm">
          {pending?.price === 0n
            ? `Nhận ${pending.name} miễn phí?`
            : `Mua ${pending?.name} với ${pending?.price.toString()} điểm?`}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setPending(undefined)}>
            Hủy
          </Button>
          <Button
            disabled={buy.isPending}
            onClick={() => pending && buy.mutate({ itemId: pending.id })}
          >
            Xác nhận
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

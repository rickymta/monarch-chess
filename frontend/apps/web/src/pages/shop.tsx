import { create } from "@bufbuild/protobuf";
import { useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import {
  CatalogKind,
  LoadoutSchema,
  ShopService,
  type CatalogItem,
  type Loadout,
} from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ComponentProps, type MutableRefObject } from "react";
import { useLocalBoardMode } from "@/board/use-board-mode";
import { ItemPreview } from "@/catalog/item-preview";
import { FIELD, isEquipped, useEquip } from "@/catalog/use-equip";
import { previewModeFor } from "@/catalog/preview-mode";
import { LoadoutPreview } from "@/catalog/loadout-preview";
import { itemsOfKind, KIND_TABS } from "@/catalog/use-catalog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Tabs } from "@/components/ui/tabs";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

function ItemAction({
  item,
  points,
  guest,
  loadout,
  equipping,
  scope,
  focusAfterEquip,
  onBuy,
  onEquip,
}: {
  item: CatalogItem;
  points: bigint | undefined;
  guest: boolean;
  loadout: Loadout | undefined;
  equipping: boolean;
  /** Where this action sits: cards stretch the equip button, the dialog footer does not. */
  scope: "card" | "dialog";
  /** Set to `scope:id` when equipping so the "Đang dùng" label that replaces the button takes focus. */
  focusAfterEquip: MutableRefObject<string | undefined>;
  onBuy(item: CatalogItem): void;
  onEquip(item: CatalogItem): void;
}) {
  if (guest && item.isDefault) {
    return <span className="text-xs text-muted-foreground">Mặc định</span>;
  }
  if (item.owned) {
    if (isEquipped(loadout, item)) {
      return (
        <span
          tabIndex={-1}
          ref={(el) => {
            if (el && focusAfterEquip.current === `${scope}:${item.id}`) {
              focusAfterEquip.current = undefined;
              el.focus();
            }
          }}
          className="text-sm font-semibold whitespace-nowrap text-primary outline-none"
        >
          Đang dùng
        </span>
      );
    }
    if (!loadout) {
      return <span className="text-sm font-semibold whitespace-nowrap text-primary">Đã có</span>;
    }
    return (
      <Button
        size="sm"
        variant="outline"
        className={cn("whitespace-nowrap", scope === "card" && "w-full")}
        aria-disabled={equipping}
        onClick={() => {
          if (equipping) return;
          focusAfterEquip.current = `${scope}:${item.id}`;
          onEquip(item);
        }}
      >
        Dùng
      </Button>
    );
  }
  if (item.rewardOnly) {
    return <span className="text-xs text-muted-foreground">Chỉ nhận qua phần thưởng</span>;
  }
  const free = item.price === 0n;
  const short = !guest && !free && (points === undefined || points < item.price);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-semibold whitespace-nowrap">
        {free ? "Miễn phí" : `${item.price.toString()} điểm`}
      </span>
      <Button
        size="sm"
        className="grow whitespace-nowrap"
        disabled={short}
        onClick={() => onBuy(item)}
      >
        {short && points !== undefined ? "Không đủ điểm" : free ? "Nhận" : "Mua"}
      </Button>
    </div>
  );
}

type ActionProps = Omit<ComponentProps<typeof ItemAction>, "item" | "scope">;

function ItemCard({
  item,
  onPreview,
  ...action
}: ActionProps & { item: CatalogItem; onPreview(item: CatalogItem): void }) {
  return (
    <li>
      <Card className="flex h-full flex-col gap-2 p-3">
        <ItemPreview item={item} />
        <div className="truncate text-sm font-semibold" title={item.name}>
          {item.name}
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="w-full whitespace-nowrap border border-border"
          aria-label={`Xem trước ${item.name}`}
          onClick={() => onPreview(item)}
        >
          Xem trước
        </Button>
        <div className="mt-auto">
          <ItemAction item={item} scope="card" {...action} />
        </div>
      </Card>
    </li>
  );
}

/** Loadout with `item` swapped in over the viewer's own (or the default items for guests). */
function previewLoadout(item: CatalogItem, all: CatalogItem[], mine: Loadout | undefined) {
  const base = (kind: CatalogKind) => all.find((i) => i.kind === kind && i.isDefault)?.id ?? "";
  const loadout = create(LoadoutSchema, {
    pieces3d: mine?.pieces3d || base(CatalogKind.PIECES_3D),
    pieces2d: mine?.pieces2d || base(CatalogKind.PIECES_2D),
    board: mine?.board || base(CatalogKind.BOARD),
  });
  const field = FIELD[item.kind];
  if (field) loadout[field] = item.id;
  return loadout;
}

/** Mounted only while the dialog is open, so its WebGL context is released on close. */
function PreviewBody({ item, loadout }: { item: CatalogItem; loadout: Loadout }) {
  // Local mode: opening a preview must not overwrite the stored 2D/3D preference.
  const initial = previewModeFor(item.kind);
  const mode = useLocalBoardMode(initial);
  const no3d = item.kind === CatalogKind.PIECES_3D && !mode.webgl;
  return (
    <LoadoutPreview
      loadout={loadout}
      {...mode}
      unavailable={no3d ? "Thiết bị không hỗ trợ xem 3D" : undefined}
    />
  );
}

export function ShopPage() {
  const { me, isGuest } = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const [kind, setKind] = useState(CatalogKind.PIECES_3D);
  const [pending, setPending] = useState<CatalogItem>();
  const [previewId, setPreviewId] = useState<string>();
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
    setPreviewId(undefined);
    setPending(item);
  };
  const allItems = catalog.data?.items ?? [];
  const shown = itemsOfKind(allItems, kind);
  const previewing = allItems.find((i) => i.id === previewId);
  const actionProps = {
    points: me?.points,
    guest: isGuest,
    loadout: me?.loadout,
    equipping,
    focusAfterEquip,
    onBuy,
    onEquip: equip,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-heading text-xl text-primary">Cửa hàng</h1>
        {me ? <span className="text-sm">Điểm: {me.points.toString()}</span> : null}
      </div>
      <Tabs
        label="Loại vật phẩm"
        value={String(kind)}
        options={KIND_TABS.map((t) => ({ value: String(t.kind), label: t.label }))}
        onChange={(v) => setKind(Number(v) as CatalogKind)}
      >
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
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {shown.map((i) => (
              <ItemCard
                key={i.id}
                item={i}
                onPreview={(it) => setPreviewId(it.id)}
                {...actionProps}
              />
            ))}
          </ul>
        )}
      </Tabs>
      <Dialog
        open={!!previewing}
        title={`Xem trước ${previewing?.name ?? ""}`}
        className="max-w-xl"
        onClose={() => setPreviewId(undefined)}
      >
        {previewing ? (
          <div className="space-y-4">
            <PreviewBody
              key={previewing.id}
              item={previewing}
              loadout={previewLoadout(previewing, allItems, me?.loadout)}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ItemAction item={previewing} scope="dialog" {...actionProps} />
              <Button data-autofocus variant="ghost" onClick={() => setPreviewId(undefined)}>
                Đóng
              </Button>
            </div>
          </div>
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

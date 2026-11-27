import {
  createConnectQueryKey,
  useMutation,
  useQuery,
  useTransport,
} from "@connectrpc/connect-query";
import { AccountService, CatalogKind, ShopService, type CatalogItem } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ItemPreview } from "@/catalog/item-preview";
import { itemsOfKind, KIND_TABS } from "@/catalog/use-catalog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

function ItemCard({
  item,
  points,
  guest,
  onBuy,
}: {
  item: CatalogItem;
  points: bigint | undefined;
  guest: boolean;
  onBuy(item: CatalogItem): void;
}) {
  let action;
  if (item.owned) {
    action = <span className="text-sm font-semibold text-primary">Đã có</span>;
  } else if (item.rewardOnly) {
    action = <span className="text-xs text-muted-foreground">Chỉ nhận qua phần thưởng</span>;
  } else {
    const short = !guest && (points === undefined || points < item.price);
    action = (
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{item.price.toString()} điểm</span>
        <Button size="sm" disabled={short} onClick={() => onBuy(item)}>
          {short && points !== undefined ? "Không đủ điểm" : "Mua"}
        </Button>
      </div>
    );
  }
  return (
    <li>
      <Card className="flex h-full flex-col gap-2 p-3">
        <ItemPreview item={item} />
        <div className="truncate text-sm font-semibold">{item.name}</div>
        <div className="mt-auto">{action}</div>
      </Card>
    </li>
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
  const catalog = useQuery(ShopService.method.listCatalog, {});
  const invalidateAll = () => {
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({
        schema: ShopService.method.listCatalog,
        input: {},
        transport,
        cardinality: "finite",
      }),
    });
    void queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({
        schema: AccountService.method.getMe,
        input: {},
        transport,
        cardinality: "finite",
      }),
    });
  };
  const buy = useMutation(ShopService.method.buy, {
    onSuccess: (res) => {
      setPending(undefined);
      invalidateAll();
      toast.show(`Đã mua ${res.item?.name ?? ""}`.trim(), "success");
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
    setPending(item);
  };
  const shown = itemsOfKind(catalog.data?.items ?? [], kind);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-heading text-xl text-primary">Cửa hàng</h1>
        {me ? <span className="text-sm">Điểm: {me.points.toString()}</span> : null}
      </div>
      <div role="tablist" aria-label="Loại vật phẩm" className="flex gap-2">
        {KIND_TABS.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="tab"
            aria-selected={kind === t.kind}
            onClick={() => setKind(t.kind)}
            className={cn(
              "h-9 rounded-md border px-3 text-sm font-semibold",
              kind === t.kind
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border hover:bg-white/5",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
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
            <ItemCard key={i.id} item={i} points={me?.points} guest={isGuest} onBuy={onBuy} />
          ))}
        </ul>
      )}
      <Dialog open={!!pending} title="Xác nhận mua" onClose={() => setPending(undefined)}>
        <p className="mb-4 text-sm">
          Mua {pending?.name} với {pending?.price.toString()} điểm?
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

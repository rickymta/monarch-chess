import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { AdminCatalogService, CatalogKind, type CatalogItem } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorMessage } from "@/lib/errors";
import { SalesChart } from "./sales-chart";

const MAX_PRICE = 1_000_000;
const MAX_SORT = 10_000;

const KINDS: readonly [CatalogKind, string][] = [
  [CatalogKind.PIECES_3D, "Quân 3D"],
  [CatalogKind.PIECES_2D, "Quân 2D"],
  [CatalogKind.BOARD, "Bàn cờ"],
];

const wholeInRange = (s: string, max: number) =>
  s.trim() !== "" && Number.isInteger(Number(s)) && Number(s) >= 0 && Number(s) <= max;

/** One editable catalog row; saved on its own through updateItem. */
function ItemRow({ item }: { item: CatalogItem }) {
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(String(item.price));
  const [sort, setSort] = useState(String(item.sortOrder));
  const [enabled, setEnabled] = useState(item.enabled);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const queryClient = useQueryClient();
  const toast = useToast();
  const update = useMutation(AdminCatalogService.method.updateItem);

  const trimmed = name.trim();
  const valid =
    trimmed.length >= 1 &&
    trimmed.length <= 64 &&
    wholeInRange(price, MAX_PRICE) &&
    wholeInRange(sort, MAX_SORT);
  const dirty =
    name !== item.name ||
    price !== String(item.price) ||
    sort !== String(item.sortOrder) ||
    enabled !== item.enabled;

  const save = async () => {
    setError(undefined);
    try {
      await update.mutateAsync({
        itemId: item.id,
        name: trimmed,
        price: BigInt(price),
        enabled,
        sortOrder: Number(sort),
        reason: reason.trim(),
      });
      await queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({
          schema: AdminCatalogService.method.listItems,
          cardinality: undefined,
        }),
      });
      toast.show("Đã lưu vật phẩm", "success");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <TableRow>
      <TableCell>
        <Input
          aria-label="Tên"
          value={name}
          maxLength={64}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="mt-1 flex gap-1">
          {item.isDefault && <Badge tone="primary">Mặc định</Badge>}
          {item.rewardOnly && <Badge>Chỉ phần thưởng</Badge>}
        </div>
        <Input
          aria-label="Lý do (không bắt buộc)"
          className="mt-1 h-8 text-xs"
          placeholder="Lý do (không bắt buộc)"
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </TableCell>
      <TableCell className="w-32">
        <Input
          aria-label="Giá"
          inputMode="numeric"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </TableCell>
      <TableCell className="w-28">
        <Input
          aria-label="Thứ tự"
          inputMode="numeric"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        />
      </TableCell>
      <TableCell>
        <input
          type="checkbox"
          aria-label="Bật bán"
          disabled={item.isDefault && item.enabled}
          title={item.isDefault ? "Vật phẩm mặc định luôn được bật" : undefined}
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
      </TableCell>
      <TableCell>
        <Button size="sm" disabled={!dirty || !valid || update.isPending} onClick={save}>
          Lưu
        </Button>
      </TableCell>
    </TableRow>
  );
}

export function ShopPage() {
  const list = useQuery(AdminCatalogService.method.listItems, {});
  const items = list.data?.items ?? [];

  return (
    <div>
      <PageHeader title="Cửa hàng" />
      {list.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          {list.isLoading && <p className="text-sm text-muted-foreground">Đang tải…</p>}
          {list.data && items.length === 0 && (
            <p className="text-sm text-muted-foreground">Chưa có vật phẩm nào</p>
          )}
          {KINDS.map(([kind, label]) => {
            const group = items.filter((i) => i.kind === kind);
            if (group.length === 0) return null;
            return (
              <Card key={kind}>
                <h2 className="mb-3 font-heading text-base text-primary">{label}</h2>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tên</TableHead>
                      <TableHead>Giá (điểm)</TableHead>
                      <TableHead>Thứ tự</TableHead>
                      <TableHead>Đang bán</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.map((item) => (
                      <ItemRow
                        key={`${item.id}:${item.name}:${item.price}:${item.sortOrder}:${item.enabled}`}
                        item={item}
                      />
                    ))}
                  </TableBody>
                </Table>
              </Card>
            );
          })}
        </div>
        <SalesChart />
      </div>
    </div>
  );
}

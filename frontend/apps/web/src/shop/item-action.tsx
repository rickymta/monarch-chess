import type { CatalogItem, Loadout } from "@monarch/api";
import type { MutableRefObject } from "react";
import { isEquipped } from "@/catalog/use-equip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ItemAction({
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

/** Short state label for the item, shown on cards and in the stage header. */
export function statusLabel(
  item: CatalogItem,
  loadout: Loadout | undefined,
  guest: boolean,
): string | undefined {
  if (guest) return item.isDefault ? "Mặc định" : item.rewardOnly ? "Phần thưởng" : undefined;
  if (item.owned) return isEquipped(loadout, item) ? "Đang dùng" : "Đã có";
  return item.rewardOnly ? "Phần thưởng" : undefined;
}

import type { JsonValue } from "@bufbuild/protobuf";
import { useQuery } from "@connectrpc/connect-query";
import { AdminCatalogService, type CatalogItem } from "@monarch/api";
import { X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import {
  decodeLevelRewards,
  decodeSeasonRewards,
  encodeLevelRewards,
  encodeSeasonRewards,
  levelRewardsError,
  SEASON_TIERS,
  type LevelRewardRow,
  type SeasonRewards,
} from "./codec";
import { SaveBar } from "./use-save-settings";

type Values = Record<string, JsonValue>;

/** Reward-only catalog items, for the item selects. */
function useRewardItems() {
  const list = useQuery(AdminCatalogService.method.listItems, {});
  const items = (list.data?.items ?? []).filter((i) => i.rewardOnly);
  return { items, error: list.error, loaded: !!list.data };
}

function ItemOptions({
  items,
  current,
  loaded,
}: {
  items: CatalogItem[];
  current: string;
  loaded: boolean;
}) {
  // Keep a saved id that is no longer listed visible instead of silently dropping it.
  const missing = loaded && current && !items.some((i) => i.id === current);
  return (
    <>
      {missing && <option value={current}>{current}</option>}
      {items.map((i) => (
        <option key={i.id} value={i.id}>
          {i.name}
        </option>
      ))}
    </>
  );
}

export function LevelRewardsTab({ values }: { values: Values }) {
  const [rows, setRows] = useState<LevelRewardRow[]>(() =>
    decodeLevelRewards(values.level_rewards),
  );
  const { items, error, loaded } = useRewardItems();
  const setRow = (i: number, patch: Partial<LevelRewardRow>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div>
      {error && <p className="mb-3 text-sm text-destructive">{errorMessage(error)}</p>}
      <div className="max-w-xl space-y-2">
        {rows.length === 0 && (
          <p className="text-sm text-muted-foreground">Chưa có phần thưởng level nào.</p>
        )}
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              aria-label={`Level ${i + 1}`}
              className="w-24"
              inputMode="numeric"
              placeholder="Level"
              value={r.level}
              onChange={(e) => setRow(i, { level: e.target.value })}
            />
            <Select
              aria-label={`Vật phẩm level ${i + 1}`}
              value={r.itemId}
              onChange={(e) => setRow(i, { itemId: e.target.value })}
            >
              <option value="">Chọn vật phẩm…</option>
              <ItemOptions items={items} current={r.itemId} loaded={loaded} />
            </Select>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={`Xoá dòng ${i + 1}`}
              title={`Xoá dòng ${i + 1}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          size="sm"
          onClick={() => setRows([...rows, { level: "", itemId: "" }])}
        >
          Thêm dòng
        </Button>
      </div>
      <SaveBar
        entries={{ level_rewards: encodeLevelRewards(rows) }}
        error={levelRewardsError(rows)}
      />
    </div>
  );
}

export function SeasonRewardsTab({ values }: { values: Values }) {
  const [rewards, setRewards] = useState<SeasonRewards>(() =>
    decodeSeasonRewards(values.season_rewards),
  );
  const { items, error, loaded } = useRewardItems();

  return (
    <div>
      {error && <p className="mb-3 text-sm text-destructive">{errorMessage(error)}</p>}
      <div className="grid max-w-xl gap-4">
        {SEASON_TIERS.map(([tier, label]) => (
          <div key={tier}>
            <Label htmlFor={`season-${tier}`}>{`Bậc ${label}`}</Label>
            <Select
              id={`season-${tier}`}
              value={rewards[tier]}
              onChange={(e) => setRewards({ ...rewards, [tier]: e.target.value })}
            >
              <option value="">Không có</option>
              <ItemOptions items={items} current={rewards[tier]} loaded={loaded} />
            </Select>
          </div>
        ))}
      </div>
      <SaveBar entries={{ season_rewards: encodeSeasonRewards(rewards) }} />
    </div>
  );
}

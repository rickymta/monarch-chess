import type { JsonValue } from "@bufbuild/protobuf";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  decodeTimeControls,
  encodeTimeControls,
  timeControlsError,
  type TimeControlRow,
} from "./codec";
import { IntFieldGrid, intsEntries, intsError, useInts, type IntField } from "./int-fields";
import { SaveBar } from "./use-save-settings";
import { useState } from "react";

type Values = Record<string, JsonValue>;

const GAME_FIELDS: IntField[] = [
  { key: "first_move_timeout_seconds", label: "Hết giờ nước đầu (giây)", min: 1 },
  { key: "disconnect_timeout_seconds", label: "Chờ nối lại khi mất kết nối (giây)", min: 1 },
  { key: "room_expiry_minutes", label: "Phòng chờ hết hạn (phút)", min: 1 },
];

const POINTS_FIELDS: IntField[] = [
  { key: "win_points", label: "Điểm mỗi ván thắng", min: 0 },
  { key: "daily_win_points_cap", label: "Trần điểm thắng mỗi ngày", min: 0 },
  {
    key: "elo_daily_games_per_opponent",
    label: "Số ván tính Elo mỗi ngày với cùng đối thủ",
    min: 1,
  },
];

const MATCHMAKING_FIELDS: IntField[] = [
  { key: "mm_initial_range", label: "Biên độ Elo ban đầu", min: 0 },
  { key: "mm_range_step", label: "Mức mở rộng biên độ mỗi lần", min: 0 },
  { key: "mm_range_step_seconds", label: "Chu kỳ mở rộng biên độ (giây)", min: 1 },
  { key: "mm_any_after_seconds", label: "Ghép với bất kỳ ai sau (giây)", min: 1 },
  { key: "mm_rematch_cooldown_seconds", label: "Chờ ghép lại cùng đối thủ (giây)", min: 0 },
];

const PROGRESSION_FIELDS: IntField[] = [
  { key: "xp_win", label: "XP thắng", min: 0 },
  { key: "xp_draw", label: "XP hoà", min: 0 },
  { key: "xp_loss", label: "XP thua", min: 0 },
  { key: "daily_xp_cap", label: "Trần XP mỗi ngày", min: 0 },
  { key: "rank_win", label: "Điểm bậc khi thắng", min: 0 },
  { key: "rank_draw", label: "Điểm bậc khi hoà", min: 0 },
  { key: "rank_loss", label: "Điểm bậc bị trừ khi thua", min: 0 },
  { key: "rank_upset_bonus_per_tier", label: "Thưởng thắng vượt bậc (mỗi bậc chênh)", min: 0 },
  { key: "rank_upset_bonus_max", label: "Thưởng thắng vượt bậc tối đa", min: 0 },
  { key: "rank_min_ply", label: "Số nước tối thiểu để tính bậc", min: 0 },
  {
    key: "rank_daily_games_per_opponent",
    label: "Số ván tính bậc mỗi ngày với cùng đối thủ",
    min: 1,
  },
  { key: "season_min_games", label: "Số ván tối thiểu để nhận thưởng mùa", min: 0 },
];

function NumberTab({ fields, values }: { fields: IntField[]; values: Values }) {
  const [state, setState] = useInts(fields, values);
  return (
    <div>
      <IntFieldGrid fields={fields} state={state} onChange={setState} />
      <SaveBar entries={intsEntries(fields, state)} error={intsError(fields, state)} />
    </div>
  );
}

export const PointsTab = ({ values }: { values: Values }) => (
  <NumberTab fields={POINTS_FIELDS} values={values} />
);
export const MatchmakingTab = ({ values }: { values: Values }) => (
  <NumberTab fields={MATCHMAKING_FIELDS} values={values} />
);
export const ProgressionTab = ({ values }: { values: Values }) => (
  <NumberTab fields={PROGRESSION_FIELDS} values={values} />
);

/** Time control list plus the three game timeouts. */
export function GameTab({ values }: { values: Values }) {
  const [ints, setInts] = useInts(GAME_FIELDS, values);
  const [rows, setRows] = useState<TimeControlRow[]>(() =>
    decodeTimeControls(values.time_controls),
  );
  const setRow = (i: number, patch: Partial<TimeControlRow>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div>
      <h2 className="mb-2 font-heading text-base text-primary">Thể thức</h2>
      <div className="mb-6 max-w-xl space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              aria-label={`Phút thể thức ${i + 1}`}
              inputMode="decimal"
              placeholder="Phút"
              value={r.minutes}
              onChange={(e) => setRow(i, { minutes: e.target.value })}
            />
            <span className="text-sm text-muted-foreground">phút +</span>
            <Input
              aria-label={`Giây cộng thêm thể thức ${i + 1}`}
              inputMode="numeric"
              placeholder="Giây"
              value={r.increment}
              onChange={(e) => setRow(i, { increment: e.target.value })}
            />
            <span className="text-sm text-muted-foreground">giây</span>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={`Xoá thể thức ${i + 1}`}
              title={`Xoá thể thức ${i + 1}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          size="sm"
          onClick={() => setRows([...rows, { minutes: "", increment: "0" }])}
        >
          Thêm thể thức
        </Button>
      </div>
      <IntFieldGrid fields={GAME_FIELDS} state={ints} onChange={setInts} />
      <SaveBar
        entries={{ time_controls: encodeTimeControls(rows), ...intsEntries(GAME_FIELDS, ints) }}
        error={timeControlsError(rows) ?? intsError(GAME_FIELDS, ints)}
      />
    </div>
  );
}

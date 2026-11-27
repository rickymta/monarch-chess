import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { PresetGrid } from "@/game/preset-grid";
import { PRESETS, type TimePreset } from "@/game/presets";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useMaintenance } from "@/system/system-status";
import { usePoolSize, useQueue, useWaitedLabel } from "./use-queue";

const DEFAULT_PRESET = PRESETS.find((p) => p.label === "5+0") ?? PRESETS[0]!;

function label(tc: { initialSeconds: number; incrementSeconds: number }) {
  return `${tc.initialSeconds / 60}+${tc.incrementSeconds}`;
}

export function MatchmakingCard() {
  const { me } = useMe();
  const maintenance = useMaintenance();
  const { queue, join, leave, pending, error } = useQueue();
  const pool = usePoolSize();
  const waited = useWaitedLabel(queue?.joinedAtMs);
  const [choice, setChoice] = useState<TimePreset>(DEFAULT_PRESET);
  const [ratedPref, setRatedPref] = useState(true);
  const verified = !!me?.emailVerified;
  const rated = ratedPref && verified;
  const blocked = maintenance
    ? "Đang bảo trì, tạm thời chưa thể ghép trận."
    : me?.activeGameId
      ? "Bạn đang có ván dở, hãy kết thúc ván đó trước."
      : undefined;
  return (
    <Card role="region" aria-label="Ghép trận">
      <CardTitle>Ghép trận</CardTitle>
      {queue ? (
        <div className="space-y-3">
          <p className="font-semibold">Đang tìm đối thủ… {waited}</p>
          <p className="text-sm text-muted-foreground">
            {label(queue.timeControl)} · {queue.rated ? "Tính Elo" : "Không tính Elo"}
          </p>
          {pool !== undefined ? (
            <p className="text-sm text-muted-foreground">{pool} người trong hàng đợi</p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            variant="ghost"
            className="w-full"
            disabled={pending}
            onClick={() => void leave()}
          >
            Huỷ tìm
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <PresetGrid value={choice.label} onChange={setChoice} />
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-label="Tính Elo"
              aria-checked={rated}
              disabled={!verified}
              onClick={() => setRatedPref((r) => !r)}
              className={cn(
                "h-6 w-11 rounded-full border p-0.5 transition-colors disabled:opacity-50",
                rated ? "bg-primary" : "bg-background",
              )}
            >
              <span
                className={cn(
                  "block h-4 w-4 rounded-full bg-foreground transition-transform",
                  rated && "translate-x-5",
                )}
              />
            </button>
            <span className="text-sm">Tính Elo</span>
          </div>
          {!verified ? (
            <p className="text-xs text-muted-foreground">Xác minh email để chơi ván tính Elo</p>
          ) : null}
          {blocked ? <p className="text-sm text-muted-foreground">{blocked}</p> : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            className="w-full"
            disabled={pending || !!blocked}
            onClick={() => void join(choice, rated)}
          >
            Tìm trận
          </Button>
        </div>
      )}
    </Card>
  );
}

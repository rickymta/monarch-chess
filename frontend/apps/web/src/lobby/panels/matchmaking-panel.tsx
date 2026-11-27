import { RatingCategory } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { RankBadge } from "@/components/rank-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { PresetGrid } from "@/game/preset-grid";
import { PRESETS, type TimePreset } from "@/game/presets";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { usePoolSize, useQueue, useWaitedLabel } from "@/matchmaking/use-queue";
import { useMaintenance } from "@/system/system-status";

type Tab = "don" | "doi" | "rank";

const TABS = [
  { value: "don", label: "Đơn" },
  { value: "doi", label: "Đôi" },
  { value: "rank", label: "Rank" },
] as const;
const DEFAULT_PRESET = PRESETS.find((p) => p.label === "5+0") ?? PRESETS[0]!;
const CATEGORY = {
  Bullet: RatingCategory.BULLET,
  Blitz: RatingCategory.BLITZ,
  Rapid: RatingCategory.RAPID,
} as const;

function label(tc: { initialSeconds: number; incrementSeconds: number }) {
  return `${tc.initialSeconds / 60}+${tc.incrementSeconds}`;
}

function Switch({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label="Tính Elo"
      aria-checked={checked}
      onClick={onChange}
      className={cn(
        "h-6 w-11 rounded-full border p-0.5 transition-colors",
        checked ? "bg-primary" : "bg-background",
      )}
    >
      <span
        className={cn(
          "block h-4 w-4 rounded-full bg-foreground transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

/** Matchmaking: solo queue, 2v2 (not available yet) and ranked queue. */
export function MatchmakingPanel() {
  const { me } = useMe();
  const maintenance = useMaintenance();
  const { queue, join, leave, pending, error } = useQueue();
  const pool = usePoolSize();
  const waited = useWaitedLabel(queue?.joinedAtMs);
  const [tab, setTab] = useState<Tab>("don");
  const [choice, setChoice] = useState<TimePreset>(DEFAULT_PRESET);
  const [rated, setRated] = useState(true);
  const blocked = maintenance
    ? "Đang bảo trì, tạm thời chưa thể ghép trận."
    : me?.activeGameId
      ? "Bạn đang có ván dở, hãy kết thúc ván đó trước."
      : undefined;
  const errorNote = error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;

  if (queue) {
    return (
      <Card role="region" aria-label="Ghép trận" className="space-y-3">
        <p className="font-semibold">Đang tìm đối thủ… {waited}</p>
        <p className="text-sm text-muted-foreground">
          {label(queue.timeControl)} · {queue.rated ? "Tính Elo" : "Không tính Elo"}
        </p>
        {pool !== undefined ? (
          <p className="text-sm text-muted-foreground">{pool} người trong hàng đợi</p>
        ) : null}
        {errorNote}
        <Button variant="ghost" className="w-full" disabled={pending} onClick={() => void leave()}>
          Huỷ tìm
        </Button>
      </Card>
    );
  }

  const elo = me?.ratings.find((r) => r.category === CATEGORY[choice.group])?.rating;
  const seasonRank = me?.seasonRanks.find((r) => r.category === CATEGORY[choice.group]);
  return (
    <Card role="region" aria-label="Ghép trận">
      <Tabs label="Kiểu ghép trận" value={tab} options={[...TABS]} onChange={setTab}>
        {tab === "doi" ? (
          <p className="text-sm text-muted-foreground">
            Sắp ra mắt: ghép trận 2 đấu 2 chưa được hỗ trợ.
          </p>
        ) : (
          <div className="space-y-3">
            <PresetGrid value={choice.label} onChange={setChoice} />
            {tab === "don" ? (
              <div className="flex items-center gap-3">
                <Switch checked={rated} onChange={() => setRated((r) => !r)} />
                <span className="text-sm">Tính Elo</span>
              </div>
            ) : (
              <div className="space-y-1 text-sm">
                <p className="text-muted-foreground">Ván Rank luôn tính Elo và điểm rank mùa.</p>
                <p>
                  {elo !== undefined ? `Elo ${choice.group} của bạn: ` : null}
                  {elo !== undefined ? <strong>{elo}</strong> : null}
                  {elo !== undefined ? " · " : null}
                  {seasonRank ? (
                    <>
                      Hạng mùa: <RankBadge rank={seasonRank} />
                      {" · "}
                    </>
                  ) : null}
                  <Link to="/ho-so" className="text-primary">
                    Xem hồ sơ
                  </Link>
                </p>
              </div>
            )}
            {blocked ? <p className="text-sm text-muted-foreground">{blocked}</p> : null}
            {errorNote}
            <Button
              className="w-full"
              disabled={pending || !!blocked}
              onClick={() => void join(choice, tab === "rank" ? true : rated)}
            >
              {tab === "rank" ? "Tìm trận Rank" : "Tìm trận"}
            </Button>
          </div>
        )}
      </Tabs>
    </Card>
  );
}

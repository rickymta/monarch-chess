import { toJson, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import { AdminSettingsService, SeasonService } from "@monarch/api";
import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format";
import { errorMessage } from "@/lib/errors";
import { GameTab, MatchmakingTab, PointsTab, ProgressionTab } from "./number-tabs";
import { ChatTab } from "./chat-tab";
import { LevelRewardsTab, SeasonRewardsTab } from "./reward-tabs";
import { SystemTab } from "./system-tab";

const TABS = [
  { value: "game", label: "Ván đấu" },
  { value: "points", label: "Điểm và Elo" },
  { value: "matchmaking", label: "Ghép trận" },
  { value: "progression", label: "Tiến trình" },
  { value: "level", label: "Thưởng level" },
  { value: "season", label: "Thưởng mùa" },
  { value: "chat", label: "Chat" },
  { value: "system", label: "Hệ thống" },
] as const;

function CurrentSeason() {
  const query = useQuery(SeasonService.method.getCurrentSeason, {}, { retry: false });
  const season = query.data?.season;
  return (
    <section aria-label="Mùa giải hiện tại" className="mb-4 rounded-lg border bg-card p-4">
      <h2 className="mb-2 font-heading text-primary">Mùa giải hiện tại</h2>
      {query.error ? (
        <p role="status">Không tải được mùa giải hiện tại.</p>
      ) : query.isPending ? (
        <p>Đang tải…</p>
      ) : season ? (
        <p className="text-sm">
          {formatDate(season.startsAt)} – {formatDate(season.endsAt)}
        </p>
      ) : (
        <p>Chưa có mùa đang diễn ra.</p>
      )}
    </section>
  );
}

export function SettingsPage() {
  const [tab, setTab] = useState<string>("game");
  const settings = useQuery(AdminSettingsService.method.getSettings, {});

  const values: Record<string, JsonValue> = {};
  for (const s of settings.data?.settings ?? [])
    if (s.value) values[s.key] = toJson(ValueSchema, s.value);

  let body;
  if (tab === "system") body = <SystemTab />;
  else if (settings.error) {
    body = (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(settings.error)}
      </p>
    );
  } else if (!settings.data) body = <p className="text-sm text-muted-foreground">Đang tải…</p>;
  else if (tab === "game") body = <GameTab values={values} />;
  else if (tab === "points") body = <PointsTab values={values} />;
  else if (tab === "matchmaking") body = <MatchmakingTab values={values} />;
  else if (tab === "progression") body = <ProgressionTab values={values} />;
  else if (tab === "chat") body = <ChatTab values={values} />;
  else if (tab === "level") body = <LevelRewardsTab values={values} />;
  else
    body = (
      <>
        <CurrentSeason />
        <SeasonRewardsTab values={values} />
      </>
    );

  return (
    <div>
      <PageHeader title="Cài đặt" />
      <Tabs tabs={TABS} value={tab} onValueChange={setTab} aria-label="Nhóm cài đặt">
        {body}
      </Tabs>
    </div>
  );
}

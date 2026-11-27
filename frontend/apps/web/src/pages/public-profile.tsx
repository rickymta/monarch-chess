import { useQuery } from "@connectrpc/connect-query";
import { AccountService } from "@monarch/api";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Avatar } from "@/components/avatar";
import { RankBadge } from "@/components/rank-badge";
import { RatingsList, categoryLabel } from "@/components/ratings-list";
import { Card, CardTitle } from "@/components/ui/card";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { ReportButton } from "@/report/report-button";
import { ReportDialog } from "@/report/report-dialog";

export function PublicProfilePage({ id }: { id: string }) {
  const q = useQuery(AccountService.method.getPublicProfile, { userId: id });
  const { me, isLoading: meLoading, isGuest } = useMe();
  const navigate = useNavigate();
  const here = useLocation({ select: (l) => l.href });
  const [reporting, setReporting] = useState(false);
  if (q.error) return <Card role="alert">{errorMessage(q.error)}</Card>;
  const profile = q.data?.profile;
  if (!profile) return <p className="text-muted-foreground">Đang tải…</p>;
  // Hidden until we know whether the viewer is signed in (a failed GetMe is neither).
  const canReport = !meLoading && (!!me || isGuest) && me?.user?.id !== id && !!profile.user;
  const report = () =>
    me ? setReporting(true) : void navigate({ to: "/dang-nhap", search: { next: here } });
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Card className="flex items-center gap-4">
        <Avatar value={profile.user?.avatar ?? ""} size={56} />
        <div>
          <h1 className="font-heading text-xl text-primary">{profile.user?.displayName}</h1>
          <p className="text-sm text-muted-foreground">Cấp độ {profile.progress?.level ?? 1}</p>
          {/* The backend does not fill the game count yet; show it only when known. */}
          {profile.gamesPlayed > 0 && (
            <p className="text-sm text-muted-foreground">Số ván: {profile.gamesPlayed}</p>
          )}
        </div>
        {canReport ? (
          <div className="ml-auto self-start">
            <ReportButton onClick={report} />
          </div>
        ) : null}
      </Card>
      {profile.user ? (
        <ReportDialog open={reporting} onClose={() => setReporting(false)} target={profile.user} />
      ) : null}
      <Card>
        <CardTitle>Elo</CardTitle>
        <RatingsList ratings={profile.ratings} />
      </Card>
      {profile.seasonRanks.length > 0 && (
        <Card>
          <CardTitle>Hạng mùa</CardTitle>
          <ul className="space-y-1">
            {profile.seasonRanks.map((r) => (
              <li key={r.category} className="flex items-center justify-between">
                <span>{categoryLabel(r.category)}</span>
                <RankBadge rank={r} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

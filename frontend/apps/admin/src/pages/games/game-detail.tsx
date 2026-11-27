import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { AdminGameService, GameStatus, Termination } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { PlayerName } from "@/components/player-name";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import {
  formatClock,
  formatTimeControl,
  RESULT_LABEL,
  STATUS_LABEL,
  TERMINATION_LABEL,
} from "./labels";
import { ReplayBoard } from "./replay-board";

const LIVE_REFRESH_MS = 5000;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/x-chess-pgn" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function GameDetailPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"abort" | "annul">();
  const [pgnError, setPgnError] = useState<string>();

  const query = useQuery(
    AdminGameService.method.getGame,
    { gameId: id },
    // Follow an in-progress game live.
    {
      refetchInterval: (q) =>
        q.state.data?.game?.status === GameStatus.ACTIVE ? LIVE_REFRESH_MS : false,
    },
  );
  const abort = useMutation(AdminGameService.method.abortGame);
  const annul = useMutation(AdminGameService.method.annulGame);
  const exportPgn = useMutation(AdminGameService.method.exportPgn);
  const game = query.data?.game;
  const sans = useMemo(() => (game?.moves ?? []).map((m) => m.san), [game?.moves]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({
          schema: AdminGameService.method.getGame,
          cardinality: undefined,
        }),
      }),
      queryClient.invalidateQueries({
        queryKey: createConnectQueryKey({
          schema: AdminGameService.method.listGames,
          cardinality: undefined,
        }),
      }),
    ]);

  if (!game) {
    if (query.error) {
      return (
        <p role="alert" className="text-destructive">
          {errorMessage(query.error)}
        </p>
      );
    }
    return <p className="text-muted-foreground">Đang tải…</p>;
  }

  const canAbort = game.status === GameStatus.WAITING || game.status === GameStatus.ACTIVE;
  const canAnnul = game.status === GameStatus.FINISHED && game.termination !== Termination.ANNULLED;

  const onPgn = async () => {
    setPgnError(undefined);
    try {
      const res = await exportPgn.mutateAsync({ gameId: game.id });
      download(`monarch-${game.id}.pgn`, res.pgn);
    } catch (err) {
      setPgnError(errorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        title={`Ván ${game.code || game.id.slice(0, 8)}`}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void onPgn()} disabled={exportPgn.isPending}>
              Tải PGN
            </Button>
            {canAbort && (
              <Button variant="outline" onClick={() => setDialog("abort")}>
                Huỷ ván
              </Button>
            )}
            {canAnnul && <Button onClick={() => setDialog("annul")}>Annul</Button>}
          </div>
        }
      />
      {query.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {errorMessage(query.error)}
        </p>
      )}
      {pgnError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {pgnError}
        </p>
      )}
      <Card className="mb-6">
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Field label="Trắng">
            <PlayerName user={game.white} />
          </Field>
          <Field label="Đen">
            <PlayerName user={game.black} />
          </Field>
          <Field label="Thể thức">{formatTimeControl(game.timeControl)}</Field>
          <Field label="Rated">{game.rated ? "Có" : "Không"}</Field>
          <Field label="Trạng thái">{STATUS_LABEL[game.status] ?? "—"}</Field>
          <Field label="Kết quả">{RESULT_LABEL[game.result] ?? "—"}</Field>
          <Field label="Kết thúc">{TERMINATION_LABEL[game.termination] ?? "—"}</Field>
          <Field label="Bắt đầu">{formatDateTime(game.createdAt)}</Field>
          <Field label="Đồng hồ cuối">
            {game.clock
              ? `Trắng ${formatClock(game.clock.whiteMs)} · Đen ${formatClock(game.clock.blackMs)}`
              : "—"}
          </Field>
        </dl>
      </Card>
      <ReplayBoard key={game.id} moves={sans} followLatest={game.status === GameStatus.ACTIVE} />
      <ReasonDialog
        open={dialog === "abort"}
        title="Huỷ ván"
        description="Ván đang chờ hoặc đang chơi sẽ bị huỷ và không tính Elo."
        confirmLabel="Huỷ ván"
        requireReason
        onClose={() => setDialog(undefined)}
        onConfirm={async (reason) => {
          await abort.mutateAsync({ gameId: game.id, reason });
          await refresh();
          toast.show("Đã huỷ ván", "success");
        }}
      />
      <ReasonDialog
        open={dialog === "annul"}
        title="Annul ván"
        description="Xoá kết quả ván đã kết thúc; Elo và điểm thắng được hoàn lại."
        confirmLabel="Annul ván"
        requireReason
        onClose={() => setDialog(undefined)}
        onConfirm={async (reason) => {
          await annul.mutateAsync({ gameId: game.id, reason });
          await refresh();
          toast.show("Đã annul ván", "success");
        }}
      />
    </div>
  );
}

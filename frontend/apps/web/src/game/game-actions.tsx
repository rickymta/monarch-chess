import { timestampMs } from "@bufbuild/protobuf/wkt";
import { useMutation } from "@connectrpc/connect-query";
import { Color, GameService, GameStatus, type Game } from "@monarch/api";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRefetchMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { canAbort, canOfferDraw, canRespondDraw, canResign } from "./permissions";
import { useGameCache, useNow } from "./use-game";

function useGameMutations(game: Game) {
  const toast = useToast();
  const { setGame, invalidate } = useGameCache(game.id);
  const onError = (e: unknown) => toast.show(errorMessage(e), "error");
  const gameId = game.id;
  const resign = useMutation(GameService.method.resign, {
    onSuccess: (r) => setGame(r.game),
    onError,
  });
  const abort = useMutation(GameService.method.abort, {
    onSuccess: (r) => setGame(r.game),
    onError,
  });
  const respond = useMutation(GameService.method.respondDraw, {
    onSuccess: (r) => setGame(r.game),
    onError,
  });
  // The response is empty; the DrawOffered event (or this refetch) brings the state.
  const offer = useMutation(GameService.method.offerDraw, {
    onSuccess: () => invalidate(),
    onError,
  });
  return { gameId, resign, abort, respond, offer };
}

export function GameActions({ game, myColor }: { game: Game; myColor: Color }) {
  const m = useGameMutations(game);
  const [confirmResign, setConfirmResign] = useState(false);
  const respondable = canRespondDraw(game, myColor);
  const busy = m.resign.isPending || m.abort.isPending || m.respond.isPending || m.offer.isPending;
  return (
    <div className="space-y-2">
      {respondable ? (
        <div className="rounded-md border border-primary bg-primary/10 p-3 text-sm">
          <p className="mb-2">Đối thủ xin hòa.</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => m.respond.mutate({ gameId: m.gameId, accept: true })}
            >
              Đồng ý
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => m.respond.mutate({ gameId: m.gameId, accept: false })}
            >
              Từ chối
            </Button>
          </div>
        </div>
      ) : null}
      {game.drawOffer === myColor ? (
        <p className="text-sm text-muted-foreground">Đã gửi lời xin hòa.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canOfferDraw(game, myColor) ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => m.offer.mutate({ gameId: m.gameId })}
          >
            Xin hòa
          </Button>
        ) : null}
        {canResign(game, myColor) ? (
          <Button variant="destructive" disabled={busy} onClick={() => setConfirmResign(true)}>
            Đầu hàng
          </Button>
        ) : null}
        {canAbort(game, myColor) ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => m.abort.mutate({ gameId: m.gameId })}
          >
            Huỷ ván
          </Button>
        ) : null}
      </div>
      <Dialog open={confirmResign} title="Đầu hàng?" onClose={() => setConfirmResign(false)}>
        <p className="text-sm text-muted-foreground">Bạn sẽ thua ván này.</p>
        <div className="mt-4 flex gap-2">
          <Button
            variant="destructive"
            className="flex-1"
            onClick={() => {
              setConfirmResign(false);
              m.resign.mutate({ gameId: m.gameId });
            }}
          >
            Xác nhận đầu hàng
          </Button>
          <Button
            variant="outline"
            className="flex-1"
            data-autofocus
            onClick={() => setConfirmResign(false)}
          >
            Tiếp tục chơi
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

/** Waiting room: share the invite link or cancel the room. */
export function WaitingPanel({ game, myColor }: { game: Game; myColor: Color }) {
  const toast = useToast();
  const navigate = useNavigate();
  const m = useGameMutations(game);
  const [shownLink, setShownLink] = useState<string>();
  const now = useNow(1000, game.status === GameStatus.WAITING);
  const link = `${location.origin}/phong/${game.code}`;
  const left = game.deadlineAt ? Math.max(0, timestampMs(game.deadlineAt) - now) : undefined;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.show("Đã chép link mời", "success");
    } catch {
      setShownLink(link);
    }
  };
  const refetchMe = useRefetchMe();
  const cancel = () =>
    m.abort.mutate(
      { gameId: m.gameId },
      {
        onSuccess: async () => {
          // Clear activeGameId first so the lobby does not offer the cancelled room.
          await refetchMe().catch(() => undefined);
          void navigate({ to: "/" });
        },
      },
    );
  return (
    <div className="mx-auto max-w-md space-y-4 text-center">
      <p className="text-sm text-muted-foreground">
        Gửi mã hoặc link này cho bạn bè để bắt đầu ván.
      </p>
      <p className="font-mono text-3xl tracking-widest text-primary">{game.code}</p>
      {left !== undefined ? (
        <p className="text-xs text-muted-foreground">
          Phòng hết hạn sau {Math.floor(left / 60_000)}:
          {String(Math.floor(left / 1000) % 60).padStart(2, "0")}
        </p>
      ) : null}
      <div className="flex justify-center gap-2">
        <Button onClick={() => void copy()}>Chép link mời</Button>
        {canAbort(game, myColor) ? (
          <Button variant="outline" disabled={m.abort.isPending} onClick={cancel}>
            Huỷ phòng
          </Button>
        ) : null}
      </div>
      {shownLink ? (
        <Input
          readOnly
          aria-label="Link mời"
          value={shownLink}
          onFocus={(e) => e.target.select()}
        />
      ) : null}
    </div>
  );
}

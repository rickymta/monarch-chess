import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { useTransport } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { useRefetchMe } from "@/lib/auth";
import { errorMessage, MSG_OWN_ROOM } from "@/lib/errors";

/** `/phong/$code`: joins the room once, then lands on the game. Keyed by code in the router. */
export function JoinRoomPage({ code }: { code: string }) {
  const navigate = useNavigate();
  const transport = useTransport();
  const refetchMe = useRefetchMe();
  const started = useRef(false);
  const [error, setError] = useState<unknown>();
  const [activeGameId, setActiveGameId] = useState<string>();

  useEffect(() => {
    // StrictMode re-runs effects; a ref keeps the one-shot join to a single call.
    if (started.current) return;
    started.current = true;
    const toGame = (id: string) => navigate({ to: "/van/$id", params: { id }, replace: true });
    void (async () => {
      try {
        const res = await createClient(GameService, transport).joinRoom({ code });
        // The player now has an active game; keep `me` in step.
        void refetchMe();
        if (res.game) await toGame(res.game.id);
      } catch (err) {
        if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
          try {
            const { me } = await refetchMe();
            // Own room: continue that game. Any other precondition (e.g. already in a game)
            // is shown, with a way back.
            if (err.rawMessage === MSG_OWN_ROOM && me?.activeGameId) {
              await toGame(me.activeGameId);
              return;
            }
            setActiveGameId(me?.activeGameId || undefined);
          } catch {
            // Show the original error below.
          }
        }
        setError(err);
      }
    })();
  }, [code, navigate, transport, refetchMe]);

  return (
    <Card className="mx-auto max-w-md text-center">
      {error ? (
        <>
          <p role="alert" className="mb-3 text-sm text-destructive">
            {errorMessage(error)}
          </p>
          {activeGameId ? (
            <Link
              to="/van/$id"
              params={{ id: activeGameId }}
              className="mr-4 font-semibold text-primary"
            >
              Quay lại ván
            </Link>
          ) : null}
          <Link to="/" className="font-semibold text-primary">
            Về sảnh
          </Link>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Đang vào phòng…</p>
      )}
    </Card>
  );
}

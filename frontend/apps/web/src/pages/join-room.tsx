import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { useTransport } from "@connectrpc/connect-query";
import { GameService } from "@monarch/api";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { useRefetchMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";

/** `/phong/$code`: joins the room once, then lands on the game. */
export function JoinRoomPage() {
  const { code } = useParams({ strict: false }) as { code: string };
  const navigate = useNavigate();
  const transport = useTransport();
  const refetchMe = useRefetchMe();
  const started = useRef(false);
  const [error, setError] = useState<unknown>();

  useEffect(() => {
    // StrictMode re-runs effects; a ref keeps the one-shot join to a single call.
    if (started.current) return;
    started.current = true;
    const toGame = (id: string) => navigate({ to: "/van/$id", params: { id }, replace: true });
    void (async () => {
      try {
        const res = await createClient(GameService, transport).joinRoom({ code });
        if (res.game) await toGame(res.game.id);
      } catch (err) {
        // Own room, or already in a game: continue that game when there is one.
        if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
          try {
            const { me } = await refetchMe();
            if (me?.activeGameId) {
              await toGame(me.activeGameId);
              return;
            }
          } catch {
            // Fall through to the error message below.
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

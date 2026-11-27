import { Link } from "@tanstack/react-router";
import { Component, lazy, Suspense, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useMe } from "@/lib/auth";
import { useMaintenance } from "@/system/system-status";
import { useLobbyMode } from "./lobby-mode";
import { SimpleLobby } from "./simple-lobby";

const LobbyHall = lazy(() => import("./hall/lobby-hall"));

/** Falls back to the simple lobby when the 3D hall's chunk fails to load or it throws. */
class HallBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <SimpleLobby /> : this.props.children;
  }
}

export function LobbyPage() {
  const { me } = useMe();
  const maintenance = useMaintenance();
  const { mode, setMode, webgl } = useLobbyMode();
  return (
    <div className="space-y-4">
      {me?.activeGameId ? (
        <Card className="flex items-center justify-between gap-3 border-primary">
          <span className="font-semibold">Bạn đang có ván dở</span>
          <Link
            to="/van/$id"
            params={{ id: me.activeGameId }}
            className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            Quay lại
          </Link>
        </Card>
      ) : null}
      {maintenance ? (
        <p className="text-sm text-muted-foreground">
          Đang bảo trì, tạm thời chưa thể bắt đầu ván mới.
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-heading text-xl text-primary">Sảnh chờ</h1>
        {webgl ? (
          <Button variant="outline" size="sm" onClick={() => setMode(mode === "3d" ? "2d" : "3d")}>
            {mode === "3d" ? "Giao diện đơn giản" : "Sảnh 3D"}
          </Button>
        ) : null}
      </div>
      {mode === "3d" ? (
        <HallBoundary>
          <Suspense
            fallback={
              <div
                role="status"
                className="lobby-hall-loading grid h-[calc(100dvh-8.5rem)] min-h-[22rem] place-items-center rounded-lg bg-card/50 text-sm text-muted-foreground"
              >
                Đang tải sảnh 3D…
              </div>
            }
          >
            <LobbyHall onFail={() => setMode("2d")} />
          </Suspense>
        </HallBoundary>
      ) : (
        <SimpleLobby />
      )}
    </div>
  );
}

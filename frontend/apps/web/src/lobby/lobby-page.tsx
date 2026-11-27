import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { hasWebGL } from "@/board/use-board-mode";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useMe } from "@/lib/auth";
import { useMaintenance } from "@/system/system-status";
import { LobbyChat } from "./chat/lobby-chat";
import { ZonePanelFrame } from "./zone-panel-frame";
import { LOBBY_ZONES, validateLobbySearch, type ZoneId } from "./zones";
import { loadHall } from "./hall-loader";
import "./lobby-page.css";

/** Reports a thrown error (or a failed chunk load) from the 3D hall instead of blanking the page. */
class HallBoundary extends Component<
  { children: ReactNode; onError(): void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Shown instead of the hall without WebGL or when the hall fails; the zone menu still works. */
function HallUnavailable({
  reason,
  onRetry,
  boxRef,
}: {
  reason: "unsupported" | "error";
  onRetry?(): void;
  boxRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div role="status" ref={boxRef} tabIndex={-1} className="hall-unavailable">
      <h2 className="font-heading text-lg text-primary">
        {reason === "unsupported" ? "Trình duyệt không hỗ trợ 3D" : "Sảnh 3D gặp lỗi"}
      </h2>
      <p className="text-sm text-muted-foreground">
        {reason === "unsupported"
          ? "Sảnh chờ cần WebGL để hiển thị 3D. Bạn vẫn dùng được mọi chức năng: chọn một khu trên menu để mở bảng điều khiển."
          : "Không dựng được sảnh 3D. Bạn vẫn dùng được mọi chức năng: chọn một khu trên menu để mở bảng điều khiển, hoặc thử lại."}
      </p>
      {reason === "error" && onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Thử lại
        </Button>
      ) : null}
    </div>
  );
}

export function LobbyPage() {
  const { me } = useMe();
  const maintenance = useMaintenance();
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ strict: false });
  const khu = validateLobbySearch(search as Record<string, unknown>).khu;
  const webgl = hasWebGL();
  // `attempt` remounts the boundary (and the hall) on retry.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A rejected import stays rejected inside `lazy`, so every attempt gets its own component.
  const LobbyHall = useMemo(() => lazy(loadHall), [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // The old 2D/3D choice is gone; drop the stored value.
  useEffect(() => {
    try {
      window.localStorage.removeItem("monarch.lobbyMode");
    } catch {
      // Storage may be blocked; nothing to clean.
    }
  }, []);

  // The hall also selects zones by itself (walking in or out). Never let that override a
  // navigation to another page that is under way or already done.
  const select = (id?: ZoneId) => {
    if (router.state.status === "pending" || router.state.location.pathname !== "/") return;
    void navigate({ to: "/", search: id ? { khu: id } : {}, replace: true });
  };

  const zone = LOBBY_ZONES.find((z) => z.id === khu);
  const fallback = !webgl || failed;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (fallback && khu) headingRef.current?.focus({ preventScroll: true });
  }, [fallback, khu]);

  const notices =
    me?.activeGameId || maintenance ? (
      <div className="lobby-notices">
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
      </div>
    ) : null;

  // The hall fills the viewport (the dock floats over it), so its notices float over it too;
  // the no-3D fallback is an ordinary page with room left for the dock and the chat.
  return (
    <div className={fallback ? "space-y-4 p-4 pb-80" : "lobby-page"}>
      <h1 className="sr-only">Sảnh chờ</h1>
      {notices}
      {fallback ? (
        <>
          <HallUnavailable
            boxRef={boxRef}
            reason={webgl ? "error" : "unsupported"}
            onRetry={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          />
          {zone ? (
            <ZonePanelFrame
              key={zone.id}
              zone={zone}
              onClose={() => {
                select(undefined);
                boxRef.current?.focus({ preventScroll: true });
              }}
              headingRef={headingRef}
              className="zone-panel-card mx-auto max-w-2xl"
            />
          ) : null}
        </>
      ) : (
        <HallBoundary key={attempt} onError={() => setFailed(true)}>
          <Suspense
            fallback={
              <div className="lobby-hall">
                <div className="lobby-hall__loading" role="status">
                  Đang tải sảnh 3D…
                </div>
              </div>
            }
          >
            <LobbyHall zoneId={khu} onSelectZone={select} onFail={() => setFailed(true)} />
          </Suspense>
        </HallBoundary>
      )}
      <LobbyChat inZone={!!khu} />
    </div>
  );
}

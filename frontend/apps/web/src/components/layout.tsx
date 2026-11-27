import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { Coins, Crown } from "lucide-react";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { AccountMenu } from "@/components/account-menu";
import { VerifyBanner } from "@/components/verify-banner";
import { useMe } from "@/lib/auth";
import { MatchWatcher } from "@/matchmaking/match-watcher";
import { QueueIndicator } from "@/matchmaking/queue-indicator";
import { SystemBanner, SystemEvents } from "@/system/system-banner";
import { LobbyDock } from "@/lobby/dock/lobby-dock";
import { LOBBY_ZONES, zoneHex } from "@/lobby/zones";
import { ZoneNav } from "@/lobby/zone-nav";

/** A 2px strip of the zone colours, in `LOBBY_ZONES` order, along the header's bottom edge. */
const ZONE_STRIP = `linear-gradient(to right, ${LOBBY_ZONES.map((z) => zoneHex(z)).join(", ")})`;

/**
 * Publishes the banner stack's height as `--mk-banner-h` on `root`, so the board (sized from the
 * viewport, see board/board-size.ts) leaves room for the verify banner and announcements.
 */
function useBannerHeightVar(
  root: RefObject<HTMLElement | null>,
  banners: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const rootEl = root.current;
    const el = banners.current;
    if (!rootEl || !el) return;
    const publish = () =>
      rootEl.style.setProperty(
        "--mk-banner-h",
        `${Math.ceil(el.getBoundingClientRect().height)}px`,
      );
    publish();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => observer.disconnect();
  }, [root, banners]);
}

export function Layout() {
  const { me, isGuest } = useMe();
  // The lobby (the 3D hall) has no header: its dock carries brand, zones, status and account.
  const lobby = useRouterState({ select: (s) => s.location.pathname === "/" });
  const rootRef = useRef<HTMLDivElement>(null);
  const bannersRef = useRef<HTMLDivElement>(null);
  useBannerHeightVar(rootRef, bannersRef);
  return (
    <div ref={rootRef} className="app-shell flex min-h-dvh flex-col bg-background text-foreground">
      <SystemEvents />
      <MatchWatcher />
      {lobby ? null : (
        <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b bg-[rgb(10_18_19/0.88)] px-4 backdrop-blur-[6px]">
          <Link
            to="/"
            search={{}}
            className="flex items-center gap-2 font-heading text-lg text-primary"
          >
            <Crown size={20} /> Monarch
          </Link>
          <ZoneNav variant="bar" className="min-w-0" />
          <div className="ml-auto flex items-center gap-3 text-sm">
            {me ? (
              <>
                <QueueIndicator />
                <span title="Điểm" className="flex items-center gap-1 font-semibold text-primary">
                  <Coins size={16} aria-hidden="true" />
                  {me.points.toString()}
                </span>
                <span
                  title="Cấp độ"
                  className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground"
                >
                  Cấp {me.progress?.level ?? 1}
                </span>
                <AccountMenu name={me.user?.displayName ?? ""} />
              </>
            ) : isGuest ? (
              <Link to="/dang-nhap" search={{}} className="font-semibold text-primary">
                Đăng nhập
              </Link>
            ) : null}
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5"
            style={{ background: ZONE_STRIP }}
          />
        </header>
      )}
      <div ref={bannersRef} className="app-banners">
        <SystemBanner />
        {!lobby && me && !me.emailVerified && <VerifyBanner />}
      </div>
      <main
        className={lobby ? "w-full flex-1" : "mx-auto w-full max-w-5xl flex-1 p-4 pb-24 md:pb-4"}
      >
        <Outlet />
      </main>
      {lobby ? (
        <LobbyDock />
      ) : (
        <ZoneNav
          variant="tabs"
          className="fixed inset-x-0 bottom-0 z-20 border-t bg-[rgb(10_18_19/0.94)] backdrop-blur-[6px]"
        />
      )}
    </div>
  );
}

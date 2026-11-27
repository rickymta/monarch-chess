import { useMutation, useTransport } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { BookOpen, Coins, Crown, History, User } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useToast } from "@/components/toast";
import { VerifyBanner } from "@/components/verify-banner";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { isUnauthenticated, signOut } from "@/lib/session";
import { MatchWatcher } from "@/matchmaking/match-watcher";
import { QueueIndicator } from "@/matchmaking/queue-indicator";
import { SystemBanner, SystemEvents } from "@/system/system-banner";
import { LOBBY_ZONES, zoneHex } from "@/lobby/zones";
import { ZoneNav } from "@/lobby/zone-nav";

/** A 2px strip of the zone colours, in `LOBBY_ZONES` order, along the header's bottom edge. */
const ZONE_STRIP = `linear-gradient(to right, ${LOBBY_ZONES.map((z) => zoneHex(z)).join(", ")})`;

function AvatarMenu({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointer = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [open]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const toast = useToast();
  const leave = async () => {
    // Navigate first so the current page's queries go inactive before they are dropped.
    await navigate({ to: "/dang-nhap", search: {} });
    signOut(queryClient, transport);
  };
  const logout = useMutation(AuthService.method.logout, {
    onSuccess: leave,
    // An already-expired session is as good as logged out.
    onError: async (e) => {
      if (isUnauthenticated(e)) await leave();
      else toast.show(errorMessage(e), "error");
    },
  });
  return (
    <div ref={menuRef} className="relative">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Tài khoản"
        aria-expanded={open}
        title={name}
        onClick={() => setOpen((v) => !v)}
      >
        <User size={18} />
      </Button>
      {open && (
        <div className="absolute right-0 top-11 z-30 w-48 rounded-lg border bg-[rgb(19_13_14/0.92)] p-1 text-sm shadow-lg backdrop-blur">
          <Link
            to="/ho-so"
            className="flex items-center gap-2 rounded px-3 py-2 hover:bg-white/5"
            onClick={() => setOpen(false)}
          >
            <User size={16} aria-hidden="true" /> Hồ sơ
          </Link>
          <Link
            to="/lich-su"
            className="flex items-center gap-2 rounded px-3 py-2 hover:bg-white/5"
            onClick={() => setOpen(false)}
          >
            <History size={16} aria-hidden="true" /> Lịch sử
          </Link>
          <Link
            to="/bo-suu-tap"
            className="flex items-center gap-2 rounded px-3 py-2 hover:bg-white/5"
            onClick={() => setOpen(false)}
          >
            <BookOpen size={16} aria-hidden="true" /> Bộ sưu tập
          </Link>
          <button
            type="button"
            className="block w-full rounded px-3 py-2 text-left hover:bg-white/5"
            onClick={() => logout.mutate({})}
          >
            Đăng xuất
          </button>
        </div>
      )}
    </div>
  );
}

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
  const rootRef = useRef<HTMLDivElement>(null);
  const bannersRef = useRef<HTMLDivElement>(null);
  useBannerHeightVar(rootRef, bannersRef);
  return (
    <div ref={rootRef} className="app-shell flex min-h-dvh flex-col bg-background text-foreground">
      <SystemEvents />
      <MatchWatcher />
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
              <AvatarMenu name={me.user?.displayName ?? ""} />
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
      <div ref={bannersRef} className="app-banners">
        <SystemBanner />
        {me && !me.emailVerified && <VerifyBanner />}
      </div>
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 pb-24 md:pb-4">
        <Outlet />
      </main>
      <ZoneNav
        variant="tabs"
        className="fixed inset-x-0 bottom-0 z-20 border-t bg-[rgb(10_18_19/0.94)] backdrop-blur-[6px]"
      />
    </div>
  );
}

import { useMutation, useTransport } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { BookOpen, Crown, Eye, History, Home, Store, Trophy, User } from "lucide-react";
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
import { cn } from "@/lib/utils";

const links = [
  { to: "/", label: "Sảnh", icon: Home },
  { to: "/xem", label: "Xem live", icon: Eye },
  { to: "/bang-xep-hang", label: "Xếp hạng", icon: Trophy },
  { to: "/cua-hang", label: "Cửa hàng", icon: Store },
  { to: "/bo-suu-tap", label: "Bộ sưu tập", icon: BookOpen },
  { to: "/lich-su", label: "Lịch sử", icon: History },
] as const;
// "Bộ sưu tập" lives in the avatar menu on phones to keep the bottom bar to five items.
const tabLinks = links.filter((l) => l.to !== "/bo-suu-tap");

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
        <div className="absolute right-0 top-11 z-30 w-40 rounded-md border bg-card p-1 text-sm shadow-lg">
          <Link
            to="/ho-so"
            className="block rounded px-3 py-2 hover:bg-white/5"
            onClick={() => setOpen(false)}
          >
            Hồ sơ
          </Link>
          <Link
            to="/bo-suu-tap"
            className="block rounded px-3 py-2 hover:bg-white/5 md:hidden"
            onClick={() => setOpen(false)}
          >
            Bộ sưu tập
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
  const linkClass = "text-sm text-muted-foreground hover:text-foreground";
  const active = { className: "text-primary" };
  return (
    <div ref={rootRef} className="app-shell flex min-h-dvh flex-col bg-background text-foreground">
      <SystemEvents />
      <MatchWatcher />
      <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b bg-card px-4">
        <Link to="/" className="flex items-center gap-2 font-heading text-lg text-primary">
          <Crown size={20} /> Monarch
        </Link>
        <nav aria-label="Điều hướng chính" className="ml-4 hidden gap-5 md:flex">
          {links.map((l) => (
            <Link key={l.to} to={l.to} className={linkClass} activeProps={active}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {me ? (
            <>
              <QueueIndicator />
              <span title="Điểm" className="font-semibold text-primary">
                {me.points.toString()}
              </span>
              <span title="Cấp độ" className="text-muted-foreground">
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
      </header>
      <div ref={bannersRef} className="app-banners">
        <SystemBanner />
        {me && !me.emailVerified && <VerifyBanner />}
      </div>
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 pb-24 md:pb-4">
        <Outlet />
      </main>
      <nav
        aria-label="Thanh tab"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-card md:hidden"
      >
        {tabLinks.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className={cn("flex flex-1 flex-col items-center gap-1 py-2 text-xs", linkClass)}
            activeProps={active}
          >
            <Icon size={18} />
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

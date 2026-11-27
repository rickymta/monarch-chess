import { useMutation, useTransport } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { BookOpen, Crown, History, Home, Store, User } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { VerifyBanner } from "@/components/verify-banner";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { isUnauthenticated, signOut } from "@/lib/session";
import { useAnnouncement } from "@/realtime/realtime-provider";
import { cn } from "@/lib/utils";

const links = [
  { to: "/", label: "Sảnh", icon: Home },
  { to: "/cua-hang", label: "Cửa hàng", icon: Store },
  { to: "/bo-suu-tap", label: "Bộ sưu tập", icon: BookOpen },
  { to: "/lich-su", label: "Lịch sử", icon: History },
] as const;

function AvatarMenu({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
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
    <div className="relative">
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

export function Layout() {
  const { me, isGuest } = useMe();
  const announcement = useAnnouncement();
  const linkClass = "text-sm text-muted-foreground hover:text-foreground";
  const active = { className: "text-primary" };
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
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
      {announcement && (
        <div role="status" className="border-b bg-primary/10 px-4 py-2 text-center text-sm">
          {announcement}
        </div>
      )}
      {me && !me.emailVerified && <VerifyBanner />}
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 pb-24 md:pb-4">
        <Outlet />
      </main>
      <nav
        aria-label="Thanh tab"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-card md:hidden"
      >
        {links.map(({ to, label, icon: Icon }) => (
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

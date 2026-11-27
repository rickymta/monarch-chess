import { Link, Outlet } from "@tanstack/react-router";
import {
  BarChart3,
  Flag,
  LayoutDashboard,
  ListRestart,
  LogOut,
  MessageSquare,
  ScrollText,
  Settings,
  ShoppingBag,
  Swords,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { hasRole, Role } from "@/lib/role";

// minRole mirrors the backend admin.Procedures table (a hidden link is a convenience only).
export const NAV: readonly {
  to: string;
  label: string;
  icon: LucideIcon;
  minRole: Role;
}[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, minRole: Role.MODERATOR },
  { to: "/users", label: "Người dùng", icon: Users, minRole: Role.MODERATOR },
  { to: "/games", label: "Ván đấu", icon: Swords, minRole: Role.MODERATOR },
  { to: "/reports", label: "Báo cáo", icon: Flag, minRole: Role.MODERATOR },
  { to: "/chat", label: "Chat", icon: MessageSquare, minRole: Role.MODERATOR },
  { to: "/shop", label: "Cửa hàng", icon: ShoppingBag, minRole: Role.ADMIN },
  { to: "/settings", label: "Cài đặt", icon: Settings, minRole: Role.ADMIN },
  { to: "/audit", label: "Audit log", icon: ScrollText, minRole: Role.ADMIN },
  { to: "/progression", label: "Outbox tiến trình", icon: ListRestart, minRole: Role.ADMIN },
];

function NoAccess() {
  const { logout } = useAuth();
  return (
    <div className="grid min-h-screen place-items-center bg-background p-4 text-foreground">
      <div className="text-center">
        <h1 className="mb-4 font-heading text-2xl text-primary">
          Tài khoản này không có quyền quản trị
        </h1>
        <Button onClick={() => void logout()}>Đăng xuất</Button>
      </div>
    </div>
  );
}

export function Layout() {
  const { me, role, loading, logout } = useAuth();
  // No `me` means a guest or an expired session: AuthProvider is already redirecting to login.
  if (loading || !me) return null;
  if (!hasRole(role, Role.MODERATOR)) return <NoAccess />;
  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-card p-4">
        <div className="mb-6 flex items-center gap-2 font-heading text-lg text-primary">
          <BarChart3 size={20} /> Monarch Admin
        </div>
        <nav aria-label="Điều hướng admin" className="flex flex-col gap-1">
          {NAV.filter((n) => hasRole(role, n.minRole)).map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: to === "/" }}
              className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-white/5"
              activeProps={{ className: "bg-white/10 !text-primary" }}
            >
              <Icon size={16} /> {label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto pt-6 text-sm">
          <p className="mb-2 truncate text-muted-foreground">{me?.user?.displayName}</p>
          <Button variant="ghost" size="sm" onClick={() => void logout()}>
            <LogOut size={14} /> Đăng xuất
          </Button>
        </div>
      </aside>
      <main className="flex-1 p-6">
        <Outlet />
      </main>
    </div>
  );
}

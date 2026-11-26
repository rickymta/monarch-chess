import { Link, Outlet } from "@tanstack/react-router";
import {
  BarChart3,
  Flag,
  LayoutDashboard,
  ScrollText,
  Settings,
  ShoppingBag,
  Swords,
  Users,
} from "lucide-react";

const nav = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/users", label: "Người dùng", icon: Users },
  { to: "/games", label: "Ván đấu", icon: Swords },
  { to: "/reports", label: "Báo cáo", icon: Flag },
  { to: "/shop", label: "Cửa hàng", icon: ShoppingBag },
  { to: "/settings", label: "Cài đặt", icon: Settings },
  { to: "/audit", label: "Audit log", icon: ScrollText },
] as const;

export function Layout() {
  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="w-60 shrink-0 border-r bg-card p-4">
        <div className="mb-6 flex items-center gap-2 font-heading text-lg text-primary">
          <BarChart3 size={20} /> Monarch Admin
        </div>
        <nav aria-label="Điều hướng admin" className="flex flex-col gap-1">
          {nav.map(({ to, label, icon: Icon }) => (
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
      </aside>
      <main className="flex-1 p-6">
        <Outlet />
      </main>
    </div>
  );
}

import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { hasRole, type Role } from "@/lib/role";

/** Renders children only when the signed-in role is at least `min`. */
export function RoleGate({ min, children }: { min: Role; children: ReactNode }) {
  const { role, loading } = useAuth();
  if (loading) return null;
  if (!hasRole(role, min)) {
    return <p className="text-muted-foreground">Bạn không có quyền xem trang này</p>;
  }
  return <>{children}</>;
}

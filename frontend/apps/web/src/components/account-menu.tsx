import { useMutation, useTransport } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, History, User } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { useDismiss } from "@/components/use-dismiss";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { isUnauthenticated, signOut } from "@/lib/session";
import { cn } from "@/lib/utils";

/**
 * The signed-in player's account button and its menu (profile, history, collection, logout).
 * `placement` says which way the menu opens: down from the header, up from the lobby dock.
 */
export function AccountMenu({
  name,
  placement = "down",
  className,
}: {
  name: string;
  placement?: "down" | "up";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, menuRef);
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
      else toast.error(errorMessage(e));
    },
  });
  return (
    <div ref={menuRef} className={cn("relative", className)}>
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
        <div
          className={cn(
            "absolute right-0 z-30 w-48 rounded-lg border bg-[rgb(19_13_14/0.94)] p-1 text-sm shadow-lg backdrop-blur",
            placement === "up" ? "bottom-full mb-2" : "top-11",
          )}
        >
          <Link
            to="/ho-so"
            className="flex items-center gap-2 rounded px-3 py-2 hover:bg-white/5"
            onClick={close}
          >
            <User size={16} aria-hidden="true" /> Hồ sơ
          </Link>
          <Link
            to="/lich-su"
            className="flex items-center gap-2 rounded px-3 py-2 hover:bg-white/5"
            onClick={close}
          >
            <History size={16} aria-hidden="true" /> Lịch sử
          </Link>
          <Link
            to="/bo-suu-tap"
            className="flex items-center gap-2 rounded px-3 py-2 hover:bg-white/5"
            onClick={close}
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

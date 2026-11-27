import { Code, ConnectError } from "@connectrpc/connect";
import { useQuery } from "@connectrpc/connect-query";
import { AccountService } from "@monarch/api";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";

export function useMe() {
  const query = useQuery(AccountService.method.getMe, {}, { retry: false });
  const isGuest = query.error instanceof ConnectError && query.error.code === Code.Unauthenticated;
  return { me: query.data?.me, isLoading: query.isLoading, isGuest };
}

/** Renders children only for signed-in players; guests are sent to the login page. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, isGuest } = useMe();
  const navigate = useNavigate();
  const href = useLocation({ select: (l) => l.href });
  // Redirect once per mount: while the router transitions, `href` already points at the
  // login page and a second redirect would nest `next` forever.
  const redirected = useRef(false);
  useEffect(() => {
    if (!isGuest || redirected.current) return;
    redirected.current = true;
    void navigate({ to: "/dang-nhap", search: { next: href }, replace: true });
  }, [isGuest, href, navigate]);
  return me ? <>{children}</> : null;
}

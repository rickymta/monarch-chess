import { Link } from "@tanstack/react-router";
import { Coins, Crown } from "lucide-react";
import { useEffect, useRef } from "react";
import { AccountMenu } from "@/components/account-menu";
import { VerifyNotice } from "@/components/verify-banner";
import { useMe } from "@/lib/auth";
import { QueueIndicator } from "@/matchmaking/queue-indicator";
import { ZoneLinks } from "../zone-nav";
import "../zone-nav.css";
import "./lobby-dock.css";

/**
 * Publishes the dock's height (including its gap to the viewport's bottom edge) as `--dock-h` on
 * the document, so fixed UI above it (the chat) can clear it. The hall measures the dock itself.
 */
function useDockHeightVar() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () =>
      root.style.setProperty(
        "--dock-h",
        `${Math.max(0, Math.ceil(window.innerHeight - el.getBoundingClientRect().top))}px`,
      );
    publish();
    window.addEventListener("resize", publish);
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(publish);
    observer?.observe(el);
    return () => {
      window.removeEventListener("resize", publish);
      observer?.disconnect();
      root.style.removeProperty("--dock-h");
    };
  }, []);
  return ref;
}

/**
 * The lobby's only chrome: a game-style control dock along the bottom. Brand on the left, one
 * button per `LOBBY_ZONES` entry in the middle, points / level / notices / account on the right
 * (guests get the login and register links). Pop-ups open upwards.
 */
export function LobbyDock() {
  const { me, isGuest } = useMe();
  const ref = useDockHeightVar();
  return (
    <nav ref={ref} aria-label="Bảng điều khiển sảnh" className="lobby-dock">
      <Link to="/" search={{}} className="lobby-dock__brand" title="Về sảnh">
        <Crown size={20} aria-hidden="true" />
        <span>Monarch</span>
      </Link>
      <div role="group" aria-label="Các khu" className="lobby-dock__zones">
        <ZoneLinks variant="dock" />
      </div>
      <div className="lobby-dock__status">
        {me ? (
          <>
            <QueueIndicator />
            <span title="Điểm" className="lobby-dock__chip lobby-dock__points">
              <Coins size={16} aria-hidden="true" />
              {me.points.toString()}
            </span>
            <span title="Cấp độ" className="lobby-dock__chip">
              Cấp {me.progress?.level ?? 1}
            </span>
            {me.emailVerified ? null : <VerifyNotice />}
            <AccountMenu name={me.user?.displayName ?? ""} placement="up" />
          </>
        ) : isGuest ? (
          <>
            <Link to="/dang-nhap" search={{}} className="lobby-dock__link">
              Đăng nhập
            </Link>
            <Link to="/dang-ky" search={{}} className="lobby-dock__cta">
              Đăng ký
            </Link>
          </>
        ) : null}
      </div>
    </nav>
  );
}

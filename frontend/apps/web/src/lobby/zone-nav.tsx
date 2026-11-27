import { Link, useRouterState } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { useMe } from "@/lib/auth";
import { ZONE_ICONS } from "./zone-icons";
import { requestZone } from "./zone-request";
import { LOBBY_ZONES, validateLobbySearch, zoneHex, type ZoneId } from "./zones";
import "./zone-nav.css";

/**
 * The zone whose item the menu highlights, and how: on the lobby it is the open panel (`?khu=`,
 * `onPage: false`); on a zone's own full page (`LobbyZone.page`) it is that zone (`onPage: true`).
 */
function useActiveZoneInfo(): { id?: ZoneId; onPage: boolean } {
  const location = useRouterState({ select: (s) => s.location });
  if (location.pathname === "/") {
    return {
      id: validateLobbySearch(location.search as Record<string, unknown>).khu,
      onPage: false,
    };
  }
  const zone = LOBBY_ZONES.find(
    (z) =>
      "page" in z && (location.pathname === z.page || location.pathname.startsWith(`${z.page}/`)),
  );
  return { id: zone?.id, onPage: true };
}

export function useActiveZone(): ZoneId | undefined {
  return useActiveZoneInfo().id;
}

type ZoneLinksVariant = "bar" | "tabs" | "dock";

/**
 * One link per `LOBBY_ZONES` entry, shared by the header's pill bar, the phone tab bar and the
 * lobby dock (`dock/lobby-dock.tsx`), so a zone added to `zones.ts` appears in all of them.
 */
export function ZoneLinks({ variant }: { variant: ZoneLinksVariant }) {
  const { isGuest } = useMe();
  const { id: active, onPage } = useActiveZoneInfo();
  const onLobby = useRouterState({ select: (s) => s.location.pathname === "/" });
  return (
    <>
      {LOBBY_ZONES.map((zone) => {
        const Icon = ZONE_ICONS[zone.icon];
        const isActive = zone.id === active;
        const props = {
          className: "zone-nav__item",
          style: { ["--zone" as string]: zoneHex(zone) },
          title: zone.title,
          "aria-label": zone.title,
          "aria-current": isActive ? (onPage ? ("true" as const) : ("page" as const)) : undefined,
          onClick: (e: MouseEvent<HTMLAnchorElement>) => {
            // On the lobby the hall also hears the click, so the character walks (again).
            if (onLobby) requestZone(zone.id, { keyboard: e.detail === 0 });
          },
          "data-active": isActive ? "true" : undefined,
        };
        const content = (
          <>
            <Icon
              size={variant === "bar" ? 16 : 20}
              aria-hidden="true"
              className="zone-nav__icon"
            />
            <span className="zone-nav__label zone-nav__label--short">{zone.shortTitle}</span>
            <span className="zone-nav__label zone-nav__label--full">{zone.title}</span>
          </>
        );
        return "page" in zone && isGuest ? (
          <Link key={zone.id} to={zone.page} {...props}>
            {content}
          </Link>
        ) : (
          <Link key={zone.id} to="/" search={{ khu: zone.id }} {...props}>
            {content}
          </Link>
        );
      })}
    </>
  );
}

/** The header's pill bar, or the tabs of the phone bottom bar. */
export function ZoneNav({ variant, className }: { variant: "bar" | "tabs"; className?: string }) {
  return (
    <nav
      aria-label={variant === "bar" ? "Điều hướng chính" : "Thanh tab"}
      className={`zone-nav zone-nav--${variant} ${className ?? ""}`.trim()}
    >
      <ZoneLinks variant={variant} />
    </nav>
  );
}

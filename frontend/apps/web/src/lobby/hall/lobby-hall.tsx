import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { hasWebGL } from "@/board/use-board-mode";
import { pieceModel, useCatalogManifest } from "@/catalog/assets";
import { useMe } from "@/lib/auth";
import { useAvatarLook } from "../avatar";
import { CharacterOverlay } from "../overlays/character-overlay";
import { ZoneBackButton } from "../zone-back-button";
import { ZoneInterior } from "../scenes/zone-interior";
import type { InteriorInfo } from "../scenes/scene-switch";
import { ZONE_ICONS } from "../zone-icons";
import { onZoneRequest } from "../zone-request";
import { ZonePanelFrame } from "../zone-panel-frame";
import { LOBBY_ZONES, zoneHex, type ZoneId } from "../zones";
import { HallExtras, type HallExtrasHandle } from "./hall-extras";
import "./hall.css";
import { usePodiumFigures } from "./podium-data";
import { mountHall, type HallHandle } from "./world";

const ZONE_IDS = LOBBY_ZONES.map((z) => z.id);

function quality(): "low" | "high" {
  const small = window.matchMedia?.("(max-width: 767px)").matches ?? false;
  const cores = navigator.hardwareConcurrency;
  return small || (cores !== undefined && cores <= 4) ? "low" : "high";
}

/**
 * The walkable 3D lobby: the three.js scene lives in `world.ts`; this file is the DOM around it.
 * The open panel is `zoneId` (the page's `?khu=`), whatever the character is standing on: walking
 * into a zone selects it, picking a zone elsewhere (menu, label) walks the character there.
 */
export default function LobbyHall({
  zoneId,
  onSelectZone,
  onFail,
}: {
  zoneId?: ZoneId;
  onSelectZone(id?: ZoneId): void;
  onFail(): void;
}) {
  const { me } = useMe();
  const userId = me?.user?.id ?? "";
  const playerName = me?.user?.displayName ?? "Bạn";
  const [look] = useAvatarLook(userId);
  const manifest = useCatalogManifest();
  const manifestSettled = !manifest.isPending;

  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HallHandle | undefined>(undefined);
  const labelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const nameRef = useRef<HTMLDivElement>(null);
  const extrasRef = useRef<HallExtrasHandle>(null);
  const navigate = useNavigate();
  const figures = usePodiumFigures();

  // Latest values for the one-time mount below.
  const latest = useRef({
    look,
    playerName,
    onFail,
    manifest: manifest.data,
    me,
    zoneId,
    onSelectZone,
    navigate,
  });
  latest.current = {
    look,
    playerName,
    onFail,
    manifest: manifest.data,
    me,
    zoneId,
    onSelectZone,
    navigate,
  };

  const [ready, setReady] = useState(false);
  /** The hall's first frame (kit or fallback) is on screen: until then the stage shows the loader. */
  const [drawn, setDrawn] = useState(false);
  // Set while the player is inside an interior zone scene (see `scenes/`).
  const [interior, setInterior] = useState<InteriorInfo | null>(null);
  // The zone the character stands in, and the zone (from the URL) it is still walking to.
  const [standing, setStanding] = useState<string | null>(null);
  const standingRef = useRef<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  // Set when a keyboard request (or "Mở bảng") opened a panel: its heading takes focus.
  const focusHeadingNext = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;

  // Mount the scene once the catalog manifest settled (so the statue can use the player's set).
  useEffect(() => {
    if (!manifestSettled) return;
    const host = hostRef.current;
    if (!host) return;
    if (!hasWebGL()) {
      latest.current.onFail();
      return;
    }
    let cancelled = false;
    let handle: HallHandle | undefined;
    const cur = latest.current;
    const statue = cur.manifest
      ? pieceModel(cur.manifest, cur.me?.loadout?.pieces3d || "regalia")
      : undefined;
    mountHall(host, {
      zones: LOBBY_ZONES,
      look: cur.look,
      playerName: cur.playerName,
      statue,
      quality: quality(),
      onZoneChange: (id) => {
        const prev = standingRef.current;
        standingRef.current = id;
        setStanding(id);
        const cur = latest.current;
        if (pendingRef.current) {
          // Zones crossed on the way to the requested one do not change the panel.
          if (id === pendingRef.current) pendingRef.current = null;
          return;
        }
        if (id) {
          cur.onSelectZone(id as ZoneId);
        } else if (cur.zoneId === prev) {
          cur.onSelectZone(undefined);
        }
      },
      onInterior: setInterior,
      onWalkEnd: () => {
        pendingRef.current = null;
      },
      onPodiumPick: (id) => void latest.current.navigate({ to: "/nguoi-choi/$id", params: { id } }),
      onOverlay: ({ zones, player, podium }) => {
        extrasRef.current?.onFrame({ podium });
        for (const id of ZONE_IDS) {
          const el = labelRefs.current[id];
          if (!el) continue;
          const p = zones[id];
          if (p) {
            el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
            el.style.visibility = "visible";
          } else el.style.visibility = "hidden";
        }
        const tag = nameRef.current;
        if (tag) {
          if (player) {
            tag.style.transform = `translate(${player.x.toFixed(1)}px, ${player.y.toFixed(1)}px) translate(-50%, -100%)`;
            tag.style.visibility = "visible";
          } else tag.style.visibility = "hidden";
        }
      },
      onEnvReady: () => setDrawn(true),
      onContextLost: () => latest.current.onFail(),
    })
      .then((h) => {
        if (cancelled) {
          h.dispose();
          return;
        }
        handle = h;
        handleRef.current = h;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) latest.current.onFail();
      });
    return () => {
      cancelled = true;
      handle?.dispose();
      handleRef.current = undefined;
    };
  }, [manifestSettled]);

  // Publish the scrollbar-free viewport width so the full-bleed stage never causes a scrollbar.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const publish = () =>
      host.style.setProperty("--hall-vw", `${document.documentElement.clientWidth}px`);
    publish();
    window.addEventListener("resize", publish);
    return () => window.removeEventListener("resize", publish);
  }, []);

  useEffect(() => {
    handleRef.current?.setLook(look);
  }, [look, ready]);
  useEffect(() => {
    handleRef.current?.setPodium(figures);
  }, [figures, ready]);

  const zone = LOBBY_ZONES.find((z) => z.id === zoneId);
  const standingZone = LOBBY_ZONES.find((z) => z.id === standing);
  // Interior zones show their panel inside their own scene; only open zones use the drawer.
  // The drawer waits until the hall is showing again (not while an interior is up or fading).
  const openZone = !interior && zone?.scene === "open" ? zone : undefined;
  const panelOpen = !!openZone;
  const interiorZone = LOBBY_ZONES.find((z) => z.id === interior?.zoneId);

  // Walk to a zone and remember it, so zones crossed on the way do not change the panel. The
  // pending mark is set after `walkTo`: the old target ending must not clear it.
  const walkTo = (id: string) => {
    const handle = handleRef.current;
    if (!handle || standingRef.current === id) return;
    handle.walkTo(id);
    pendingRef.current = id;
  };
  const walkToRef = useRef(walkTo);
  walkToRef.current = walkTo;

  // A zone named by the URL on load (deep link) or changed by other navigation: walk there
  // unless already there or already going.
  useEffect(() => {
    if (!ready || !zoneId) return;
    if (zoneId === standingRef.current || zoneId === pendingRef.current) return;
    walkToRef.current(zoneId);
  }, [zoneId, ready]);

  // The URL left the zone the player is inside (browser Back, a link): leave the room, or go on
  // to the zone it now names. An in-flight requested walk (menu) is already handling that.
  useEffect(() => {
    if (!interior || zoneId === interior.zoneId || zoneId === pendingRef.current) return;
    if (!zoneId) handleRef.current?.exitZone();
    else walkToRef.current(zoneId);
  }, [zoneId, interior]);

  // Leaving a room unmounts the dialog that held focus: hand it back to the hall.
  const hadInterior = useRef(false);
  useEffect(() => {
    if (hadInterior.current && !interior) {
      const a = document.activeElement;
      if (!a || a === document.body) handleRef.current?.focus();
    }
    hadInterior.current = !!interior;
  }, [interior]);

  // Menu clicks: walk (again) even when the URL already names the zone.
  useEffect(
    () =>
      onZoneRequest((id, { keyboard }) => {
        if (keyboard) {
          if (latest.current.zoneId === id) headingRef.current?.focus({ preventScroll: true });
          else focusHeadingNext.current = true;
        }
        walkToRef.current(id);
      }),
    [],
  );

  // Keyboard users who opened a panel from the menu land in it.
  useEffect(() => {
    if (zoneId && focusHeadingNext.current) {
      focusHeadingNext.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [zoneId]);

  // The lobby dock floats over the bottom of the stage: publish how much (`--dock-inset`, which
  // the drawer, the sheet and the interior overlay stop at) and keep it out of the camera frame.
  const [dockInset, setDockInset] = useState(0);
  useEffect(() => {
    const host = hostRef.current;
    const dock = document.querySelector<HTMLElement>(".lobby-dock");
    if (!host) return;
    const measure = () => {
      const covered = dock
        ? Math.max(
            0,
            Math.round(host.getBoundingClientRect().bottom - dock.getBoundingClientRect().top),
          )
        : 0;
      host.style.setProperty("--dock-inset", `${covered}px`);
      setDockInset(covered);
    };
    measure();
    window.addEventListener("resize", measure);
    if (typeof ResizeObserver === "undefined")
      return () => window.removeEventListener("resize", measure);
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    if (dock) ro.observe(dock);
    return () => {
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, []);

  // Keep the player in the part of the hall the panel and the dock leave uncovered.
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const handle = handleRef.current;
    const host = hostRef.current;
    const panel = panelRef.current;
    if (!handle || !host) return;
    if (!panelOpen || !panel) {
      handle.setInset(0, dockInset);
      return;
    }
    const measure = () => {
      // Layout offsets, not client rects: the panel slides in with a transform.
      const sheet = panel.offsetWidth >= host.clientWidth - 1;
      handle.setInset(
        sheet ? 0 : Math.max(0, host.clientWidth - panel.offsetLeft),
        sheet ? Math.max(0, host.clientHeight - panel.offsetTop) : dockInset,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(panel);
    ro.observe(host);
    return () => ro.disconnect();
  }, [panelOpen, ready, openZone?.id, dockInset]);

  const closePanel = () => {
    onSelectZone(undefined);
    handleRef.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && panelOpen) {
      e.stopPropagation();
      closePanel();
    }
  };
  // Escape also closes the panel when focus rests on <body> (e.g. after clicking the canvas
  // area outside any focusable); keys inside dialogs elsewhere are left alone.
  const closeRef = useRef(closePanel);
  closeRef.current = closePanel;
  useEffect(() => {
    if (!panelOpen) return;
    const onWindowKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target === document.body) closeRef.current();
    };
    window.addEventListener("keydown", onWindowKey);
    return () => window.removeEventListener("keydown", onWindowKey);
  }, [panelOpen]);

  return (
    <div ref={hostRef} className="lobby-hall" onKeyDown={onKeyDown}>
      {!ready || !drawn ? (
        <div role="status" className="lobby-hall__loading">
          Đang dựng sảnh…
        </div>
      ) : null}

      <div className="lobby-hall__labels" style={interior ? { display: "none" } : undefined}>
        {LOBBY_ZONES.map((z) => {
          const Icon = ZONE_ICONS[z.icon];
          return (
            <button
              key={z.id}
              type="button"
              ref={(el) => {
                labelRefs.current[z.id] = el;
              }}
              className="lobby-hall__label"
              data-active={z.id === zoneId ? "true" : undefined}
              data-standing={z.scene === "open" && z.id === standing ? "true" : undefined}
              style={{ visibility: "hidden", ["--zone" as string]: zoneHex(z) }}
              onClick={() => {
                onSelectZone(z.id);
                walkTo(z.id);
              }}
              tabIndex={-1}
            >
              <strong>
                <Icon size={14} aria-hidden="true" /> {z.title}
              </strong>
              <span>{z.summary}</span>
            </button>
          );
        })}
        <div ref={nameRef} className="lobby-hall__name" style={{ visibility: "hidden" }}>
          <CharacterOverlay
            userId={userId}
            name={playerName}
            nameplateId={me?.loadout?.nameplate}
            chatFrameId={me?.loadout?.chatFrame}
          />
        </div>
        <HallExtras ref={extrasRef} figures={figures} />
      </div>

      {panelOpen ? <ZoneBackButton onClick={closePanel} /> : null}

      <div
        className="lobby-hall__hud"
        data-below-back={panelOpen ? "" : undefined}
        style={interior ? { display: "none" } : undefined}
      >
        <p className="lobby-hall__hint">
          {touch
            ? "Chạm sàn để đi · kéo để xoay"
            : "WASD / mũi tên để đi · bấm sàn để tới · chuột phải để xoay"}
        </p>
        {standingZone && zoneId !== standingZone.id ? (
          <button
            type="button"
            className="lobby-hall__reopen"
            onClick={() => {
              focusHeadingNext.current = true;
              onSelectZone(standingZone.id as ZoneId);
            }}
          >
            Mở bảng {standingZone.title}
          </button>
        ) : null}
      </div>

      <p className="sr-only" aria-live="polite">
        {standingZone ? `Bạn đang ở khu ${standingZone.title}` : ""}
      </p>

      {interior && interiorZone ? (
        <ZoneInterior
          key={interiorZone.id}
          zone={interiorZone}
          layout={interior.layout}
          onExit={() => handleRef.current?.exitZone()}
        />
      ) : null}

      {openZone ? (
        <ZonePanelFrame
          key={openZone.id}
          zone={openZone}
          onClose={closePanel}
          panelRef={panelRef}
          headingRef={headingRef}
          className="lobby-hall__panel"
          ignoreHallKeys
        />
      ) : null}
    </div>
  );
}

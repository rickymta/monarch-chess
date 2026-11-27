import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { hasWebGL } from "@/board/use-board-mode";
import { pieceModel, useCatalogManifest } from "@/catalog/assets";
import { useMe } from "@/lib/auth";
import { useAvatarLook } from "../avatar";
import { ZONE_PANELS } from "../zone-panels";
import { LOBBY_ZONES, type ZoneId } from "../zones";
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

/** The walkable 3D lobby: the three.js scene lives in `world.ts`; this file is the DOM around it. */
export default function LobbyHall({ onFail }: { onFail(): void }) {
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
  const latest = useRef({ look, playerName, onFail, manifest: manifest.data, me, navigate });
  latest.current = { look, playerName, onFail, manifest: manifest.data, me, navigate };

  const [ready, setReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [hudOpen, setHudOpen] = useState(
    () => !(window.matchMedia?.("(max-width: 767px)").matches ?? false),
  );
  const hudToggleRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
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
        setActiveId(id);
        setDismissed(false);
      },
      onPodiumPick: (id) => void latest.current.navigate({ to: "/nguoi-choi/$id", params: { id } }),
      onOverlay: ({ zones, player, podium, npcs }) => {
        extrasRef.current?.onFrame({ podium, npcs });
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

  const zone = LOBBY_ZONES.find((z) => z.id === activeId);
  const Panel = zone ? ZONE_PANELS[zone.id as ZoneId] : undefined;
  const panelOpen = !!zone && !dismissed;

  // Keep the player in the part of the hall the panel leaves uncovered.
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const handle = handleRef.current;
    const host = hostRef.current;
    const panel = panelRef.current;
    if (!handle || !host) return;
    if (!panelOpen || !panel) {
      handle.setInset(0, 0);
      return;
    }
    const measure = () => {
      // Layout offsets, not client rects: the panel slides in with a transform.
      const sheet = panel.offsetWidth >= host.clientWidth - 1;
      handle.setInset(
        sheet ? 0 : Math.max(0, host.clientWidth - panel.offsetLeft),
        sheet ? Math.max(0, host.clientHeight - panel.offsetTop) : 0,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(panel);
    ro.observe(host);
    return () => ro.disconnect();
  }, [panelOpen, ready, zone?.id]);

  const walk = (id: string) => {
    setDismissed(false);
    // On phones the list covers the hall; fold it away once a zone is picked.
    if (window.matchMedia?.("(max-width: 767px)").matches) {
      setHudOpen(false);
      // The focused button unmounts with the list; keep focus inside the HUD.
      hudToggleRef.current?.focus();
    }
    handleRef.current?.walkTo(id);
  };
  const closePanel = () => {
    setDismissed(true);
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
  useEffect(() => {
    if (panelOpen && focusHeading.current) {
      focusHeading.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [panelOpen]);

  return (
    <div ref={hostRef} className="lobby-hall" onKeyDown={onKeyDown}>
      {!ready ? (
        <div role="status" className="lobby-hall__loading">
          Đang dựng sảnh…
        </div>
      ) : null}

      <div className="lobby-hall__labels">
        {LOBBY_ZONES.map((z) => (
          <button
            key={z.id}
            type="button"
            ref={(el) => {
              labelRefs.current[z.id] = el;
            }}
            className="lobby-hall__label"
            data-active={z.id === activeId ? "true" : undefined}
            style={{
              visibility: "hidden",
              ["--zone" as string]: `#${z.color.toString(16).padStart(6, "0")}`,
            }}
            onClick={() => walk(z.id)}
            tabIndex={-1}
          >
            <strong>{z.title}</strong>
            <span>{z.summary}</span>
          </button>
        ))}
        <div ref={nameRef} className="lobby-hall__name" style={{ visibility: "hidden" }}>
          {playerName}
        </div>
        <HallExtras ref={extrasRef} figures={figures} activeId={activeId} />
      </div>

      <div className="lobby-hall__hud">
        <button
          type="button"
          ref={hudToggleRef}
          className="lobby-hall__hud-toggle"
          aria-expanded={hudOpen}
          onClick={() => setHudOpen((o) => !o)}
        >
          Các khu <span aria-hidden="true">{hudOpen ? "−" : "+"}</span>
        </button>
        {hudOpen ? (
          <>
            <ul className="lobby-hall__hud-list">
              {LOBBY_ZONES.map((z) => (
                <li key={z.id}>
                  <button
                    type="button"
                    onClick={() => walk(z.id)}
                    data-active={z.id === activeId ? "true" : undefined}
                  >
                    <span
                      className="lobby-hall__swatch"
                      style={{ background: `#${z.color.toString(16).padStart(6, "0")}` }}
                      aria-hidden="true"
                    />
                    Đi tới {z.title}
                  </button>
                </li>
              ))}
            </ul>
            <p className="lobby-hall__hint">
              {touch
                ? "Chạm sàn để đi · kéo để xoay"
                : "WASD / mũi tên để đi · bấm sàn để tới · chuột phải để xoay"}
            </p>
          </>
        ) : null}
        {zone && dismissed ? (
          <button
            type="button"
            className="lobby-hall__reopen"
            onClick={() => {
              focusHeading.current = true;
              setDismissed(false);
            }}
          >
            Mở bảng {zone.title}
          </button>
        ) : null}
      </div>

      <p className="sr-only" aria-live="polite">
        {zone ? `Bạn đang ở khu ${zone.title}` : ""}
      </p>

      {panelOpen && zone && Panel ? (
        <section
          key={zone.id}
          role="region"
          aria-label={`Bảng khu ${zone.title}`}
          ref={panelRef}
          className="lobby-hall__panel"
          data-hall-ignore-keys
        >
          <header className="lobby-hall__panel-head">
            <div>
              <h2 ref={headingRef} tabIndex={-1} className="font-heading text-lg outline-none">
                {zone.title}
              </h2>
              <p className="text-sm text-muted-foreground">{zone.summary}</p>
            </div>
            <button type="button" aria-label="Đóng bảng" onClick={closePanel}>
              ×
            </button>
          </header>
          <div className="lobby-hall__panel-body">
            <Panel />
          </div>
        </section>
      ) : null}
    </div>
  );
}

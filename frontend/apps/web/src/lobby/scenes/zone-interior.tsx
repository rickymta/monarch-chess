import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ZoneBackButton } from "../zone-back-button";
import { ZonePanelFrame } from "../zone-panel-frame";
import type { LobbyZone } from "../zones";
import type { InteriorLayout } from "./interior";
import "./zone-interior.css";

const PHONE = "(max-width: 767px)";

function usePhone(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia?.(PHONE);
      m?.addEventListener?.("change", cb);
      return () => m?.removeEventListener?.("change", cb);
    },
    () => window.matchMedia?.(PHONE).matches ?? false,
    () => false,
  );
}

/** The panel sits a little inside the board's frame, so camera sway never shows a gap. */
const BOARD_INSET = 0.025;

/**
 * DOM over a zone's interior scene: the NPC's dialog, and the zone's panel laid over the 3D
 * electronic board (a bottom sheet on phones, where the board is only decoration).
 */
export function ZoneInterior({
  zone,
  layout,
  onExit,
}: {
  zone: LobbyZone;
  layout: InteriorLayout;
  /** Leave the room (Esc or "Quay lại sảnh"). */
  onExit(): void;
}) {
  const npc = zone.npc;
  const phone = usePhone();
  const titleId = useId();
  const [line, setLine] = useState(npc?.greeting ?? "");
  const [panelShown, setPanelShown] = useState(!phone);
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Phones start with the dialog; wide screens show the board's panel at once.
  useEffect(() => {
    setPanelShown(!phone);
  }, [phone]);

  // Keyboard users land in the dialog.
  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);

  // Closing the panel unmounts the button that held focus: land in the dialog.
  const wasShown = useRef(panelShown);
  useEffect(() => {
    if (wasShown.current && !panelShown) {
      const a = document.activeElement;
      if (!a || a === document.body) dialogRef.current?.focus({ preventScroll: true });
    }
    wasShown.current = panelShown;
  }, [panelShown]);

  // Moves focus into the panel once it is on screen.
  const focusPanel = useRef(false);
  useEffect(() => {
    if (panelShown && focusPanel.current) {
      focusPanel.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [panelShown]);

  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const closeSheet = phone && panelShown;
  const closeSheetRef = useRef(closeSheet);
  closeSheetRef.current = closeSheet;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Esc typed into a field (or aimed at something else on the page) is not ours.
      const t = e.target;
      if (t instanceof HTMLElement) {
        if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
        const mine =
          t === document.body || t instanceof HTMLCanvasElement || !!rootRef.current?.contains(t);
        if (!mine) return;
      }
      e.preventDefault();
      if (closeSheetRef.current) setPanelShown(false);
      else exitRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { board, npc: at } = layout;
  const insetX = board.w * BOARD_INSET;
  const insetY = board.h * BOARD_INSET;
  const panelStyle = phone
    ? undefined
    : {
        left: board.x + insetX,
        top: board.y + insetY,
        width: Math.max(0, board.w - insetX * 2),
        height: Math.max(0, board.h - insetY * 2),
        // The overlay ends above the lobby dock: never run under it.
        maxHeight: `calc(100% - ${board.y + insetY}px)`,
      };
  const dialogStyle = phone ? undefined : { left: at.x + 16, top: at.y };

  // Keep the dialog inside the room: its height grows with the reply, so clamp after layout.
  useLayoutEffect(() => {
    const el = dialogRef.current;
    const room = el?.offsetParent as HTMLElement | null;
    if (!el || !room || phone) return;
    const margin = 12;
    el.style.top = `${Math.max(margin, Math.min(at.y, room.clientHeight - el.offsetHeight - margin))}px`;
    el.style.left = `${Math.max(margin, Math.min(at.x + 16, room.clientWidth - el.offsetWidth - margin))}px`;
  }, [at.x, at.y, line, phone, panelShown]);

  return (
    <div ref={rootRef} className="lobby-interior" data-hall-ignore-keys>
      <p className="sr-only" aria-live="polite">
        {`Bạn đang ở trong khu ${zone.title}`}
      </p>

      <ZoneBackButton onClick={onExit} />

      {panelShown ? (
        <ZonePanelFrame
          zone={zone}
          onClose={() => setPanelShown(false)}
          headingRef={headingRef}
          className={phone ? "lobby-hall__panel lobby-interior__sheet" : "lobby-interior__panel"}
          panelStyle={panelStyle}
          ignoreHallKeys
        />
      ) : null}

      {npc && !(phone && panelShown) ? (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="lobby-interior__dialog"
          style={dialogStyle}
        >
          <h3 id={titleId} className="lobby-interior__name">
            {npc.name}
          </h3>
          <p className="lobby-interior__line" aria-live="polite">
            {line}
          </p>
          <div className="lobby-interior__choices">
            {npc.lines?.map((l) => (
              <button key={l.ask} type="button" onClick={() => setLine(l.reply)}>
                {l.ask}
              </button>
            ))}
            <button
              type="button"
              className="lobby-interior__open"
              onClick={() => {
                focusPanel.current = true;
                if (panelShown) headingRef.current?.focus({ preventScroll: true });
                else setPanelShown(true);
              }}
            >
              Mở bảng
            </button>
            <button type="button" className="lobby-interior__back" onClick={onExit}>
              Quay lại sảnh
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

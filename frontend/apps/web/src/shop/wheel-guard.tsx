import { useEffect, useRef, useState, type RefObject } from "react";

const HINT_MS = 1500;

/**
 * OrbitControls (three 0.187) treats a Ctrl wheel event as a trackpad pinch and multiplies its
 * delta by 10, so one Ctrl + mouse-wheel notch (~100px) or a line-mode event would jump most of
 * the zoom range. Such events are swapped for one of these small pixel deltas instead. Pinch
 * deltas are already small and pass through untouched.
 */
export const ZOOM_STEP = 12;
/** One click of the zoom buttons (about 1/7 of the showcase's zoom range). */
export const BUTTON_STEP = 30;
const NOTCH_MIN = 50;

/** Events this module dispatched itself; the guard lets them through as they are. */
const synthetic = new WeakSet<Event>();

function sendWheel(target: EventTarget, deltaY: number, clientX: number, clientY: number) {
  const e = new WheelEvent("wheel", {
    deltaY,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  synthetic.add(e);
  target.dispatchEvent(e);
}

/**
 * Keeps plain mouse-wheel scrolling away from a 3D canvas: without Ctrl/Cmd the wheel event is
 * stopped in the capture phase (OrbitControls never sees it, the page still scrolls) and a hint
 * shows briefly. With Ctrl/Cmd the event passes through and zooms the canvas.
 */
export function useWheelGuard(ref: RefObject<HTMLElement | null>): { hint: boolean } {
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bound = useRef<HTMLElement | null>(null);
  const handler = useRef((e: WheelEvent) => {
    if (synthetic.has(e)) return;
    if (e.ctrlKey && (e.deltaMode !== 0 || Math.abs(e.deltaY) >= NOTCH_MIN) && e.target) {
      e.stopPropagation();
      e.preventDefault(); // no browser page zoom either
      sendWheel(e.target, Math.sign(e.deltaY) * ZOOM_STEP, e.clientX, e.clientY);
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    setHint(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHint(false), HINT_MS);
  });
  // No dependency list: the guarded element may mount later than the host component.
  useEffect(() => {
    const el = ref.current;
    if (el === bound.current) return;
    bound.current?.removeEventListener("wheel", handler.current, true);
    bound.current = el;
    el?.addEventListener("wheel", handler.current, { capture: true });
  });
  useEffect(() => {
    const fn = handler.current;
    return () => {
      bound.current?.removeEventListener("wheel", fn, true);
      bound.current = null;
      clearTimeout(timer.current);
    };
  }, []);
  return { hint };
}

/** Floating hint shown while the wheel guard swallows a plain wheel event. */
export function ZoomHint({ show }: { show: boolean }) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center"
    >
      {show ? (
        <span className="rounded-full bg-black/70 px-3 py-1 text-xs text-white">
          Giữ Ctrl (⌘) và lăn để phóng to
        </span>
      ) : null}
    </div>
  );
}

/** Zooms the first canvas under `root` by sending it a Ctrl+wheel event (works for OrbitControls). */
export function zoomCanvas(root: HTMLElement | null, dir: "in" | "out") {
  const canvas = root?.querySelector("canvas");
  if (!canvas) return;
  const r = canvas.getBoundingClientRect();
  sendWheel(
    canvas,
    dir === "in" ? -BUTTON_STEP : BUTTON_STEP,
    r.left + r.width / 2,
    r.top + r.height / 2,
  );
}

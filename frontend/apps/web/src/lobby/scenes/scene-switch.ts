import type { WebGLRenderer } from "three";
import type { AvatarLook } from "../avatar";
import type { LobbyZone } from "../zones";
import { buildInterior, preloadInterior, type Interior, type InteriorLayout } from "./interior";
import {
  advance,
  blackAlpha,
  createTransition,
  flyProgress,
  isBusy,
  reverseTransition,
  startTransition,
  visibleScene,
  type Transition,
} from "./transition";

/**
 * Switches the hall's renderer between the hall scene and a zone's interior. The hall keeps its
 * own scene and camera; this module owns the transition state, the black fade cover, and the
 * lazily built interior (freed when leaving). `world.ts` calls `step` every frame and reacts to
 * the hooks.
 */

export interface InteriorInfo {
  zoneId: string;
  layout: InteriorLayout;
}

export interface SceneSwitchDeps {
  renderer: WebGLRenderer;
  host: HTMLElement;
  quality: "low" | "high";
  getLook(): AvatarLook;
  /** CSS size of the canvas. */
  getSize(): { w: number; h: number };
  /** The interior is on screen (with its overlay layout), or gone (null). */
  onInterior?(info: InteriorInfo | null): void;
  /** The screen is black and the hall is about to be shown again after leaving `zone`. */
  onLeave(zone: LobbyZone): void;
}

export interface SceneSwitch {
  /** Current phase of the transition machine. */
  readonly state: Transition;
  /** The zone being entered, shown or left; null in the hall. */
  readonly zone: LobbyZone | null;
  /** A fade is running. */
  readonly busy: boolean;
  /** Hall input must be ignored: a fade runs or the interior is up. */
  readonly locked: boolean;
  visible(): "hall" | "interior";
  /** 0..1: how far the camera has flown towards the zone (0 with reduced motion). */
  fly(): number;
  enter(zone: LobbyZone): boolean;
  exit(): boolean;
  /** Turns an enter that has not swapped yet back to the hall (the interior is never built). */
  reverse(): boolean;
  /** Follows `prefers-reduced-motion` changes from now on. */
  setReduced(reduced: boolean): void;
  /** Advances the machine; returns whether the transition finished in this step. */
  step(dt: number): { finished: boolean };
  /** Draws the interior (call only while `visible() === "interior"`). */
  draw(dt: number): void;
  resize(): void;
  setLook(look: AvatarLook): void;
  dispose(): void;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export function createSceneSwitch(deps: SceneSwitchDeps): SceneSwitch {
  let state = createTransition(prefersReducedMotion());
  let zone: LobbyZone | null = null;
  let interior: Interior | undefined;
  // Fetch the room kit while the player is still in the hall so entering shows the finished room.
  const releasePreload = preloadInterior(deps.renderer, deps.quality);

  const cover = document.createElement("div");
  cover.setAttribute("aria-hidden", "true");
  cover.style.cssText =
    "position:absolute;inset:0;background:#000;opacity:0;display:none;pointer-events:none;z-index:4";
  deps.host.append(cover);

  const paintCover = () => {
    const a = blackAlpha(state);
    cover.style.opacity = a.toFixed(3);
    cover.style.display = a > 0 ? "block" : "none";
  };

  function build() {
    if (!zone) return;
    interior = buildInterior(zone, deps.getLook(), deps.quality, deps.renderer);
    publish();
    interior.greet();
  }
  function publish() {
    if (!interior || !zone) return;
    const { w, h } = deps.getSize();
    interior.setAspect(w / h);
    deps.onInterior?.({ zoneId: zone.id, layout: interior.layout(w, h) });
  }
  function free() {
    interior?.dispose();
    interior = undefined;
    deps.onInterior?.(null);
  }

  return {
    get state() {
      return state;
    },
    get zone() {
      return zone;
    },
    get busy() {
      return isBusy(state);
    },
    get locked() {
      return state.phase !== "hall";
    },
    visible: () => visibleScene(state),
    fly: () => flyProgress(state),
    enter(z) {
      const next = startTransition(state, "enter");
      if (next === state) return false;
      state = next;
      zone = z;
      paintCover();
      return true;
    },
    exit() {
      const next = startTransition(state, "exit");
      if (next === state) return false;
      state = next;
      paintCover();
      return true;
    },
    reverse() {
      const next = reverseTransition(state);
      if (next === state) return false;
      state = next;
      paintCover();
      return true;
    },
    setReduced(reduced) {
      state = { ...state, reduced };
    },
    step(dt) {
      const r = advance(state, dt);
      state = r.state;
      // A reversed enter ends back in the hall without ever having swapped.
      if (r.finished && state.phase === "hall" && zone && !interior) zone = null;
      if (r.swapped === "interior") build();
      if (r.swapped === "hall" && zone) {
        const left = zone;
        free();
        zone = null;
        deps.onLeave(left);
      }
      paintCover();
      return { finished: !!r.finished };
    },
    draw(dt) {
      if (!interior) return;
      interior.update(dt, flyProgress(state));
      // The hall and the room may be tuned for different tone mapping (each depends on whether its
      // own kit loaded): draw the room with its own, then give the hall's back.
      const r = deps.renderer;
      const { toneMapping, toneMappingExposure } = interior;
      const prev = { tm: r.toneMapping, ex: r.toneMappingExposure };
      if (toneMapping !== undefined) r.toneMapping = toneMapping;
      if (toneMappingExposure !== undefined) r.toneMappingExposure = toneMappingExposure;
      try {
        r.render(interior.scene, interior.camera);
      } finally {
        r.toneMapping = prev.tm;
        r.toneMappingExposure = prev.ex;
      }
    },
    resize() {
      if (interior) publish();
    },
    setLook(look) {
      interior?.setLook(look);
    },
    dispose() {
      free();
      releasePreload();
      cover.remove();
    },
  };
}

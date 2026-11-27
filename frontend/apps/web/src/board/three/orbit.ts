import { MOUSE } from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

/** Camera limits for the player's orbit. Polar is measured from straight up. */
export const ORBIT = {
  minPolar: Math.PI / 2 - 1.49,
  maxPolar: Math.PI / 2 - 0.28,
  minDistance: 10,
  maxDistance: 24,
  rotateSpeed: 0.5,
} as const;

/**
 * Mouse: right button rotates, wheel/middle zooms, left is free for square clicks.
 * Touch keeps OrbitControls' defaults (one finger rotates, two fingers zoom). No panning.
 */
export function configureOrbit(controls: OrbitControls, onStart: () => void): void {
  controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  controls.rotateSpeed = ORBIT.rotateSpeed;
  controls.addEventListener("start", onStart);
  controls.enablePan = false;
  controls.enableDamping = false;
  controls.minPolarAngle = ORBIT.minPolar;
  controls.maxPolarAngle = ORBIT.maxPolar;
  controls.minDistance = ORBIT.minDistance;
  controls.maxDistance = ORBIT.maxDistance;
  controls.target.set(0, 0, 0);
}

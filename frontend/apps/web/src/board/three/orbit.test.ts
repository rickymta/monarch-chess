import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOUSE, PerspectiveCamera, TOUCH } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { configureOrbit, ORBIT } from "./orbit";

let el: HTMLDivElement;
let controls: OrbitControls;
const onStart = vi.fn();

function pointer(type: string, init: { button: number; buttons: number; x: number; y: number }) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: init.button,
    buttons: init.buttons,
    clientX: init.x,
    clientY: init.y,
  });
  el.dispatchEvent(event);
  return event;
}

function drag(button: number) {
  const buttons = button === 2 ? 2 : 1;
  pointer("pointerdown", { button, buttons, x: 100, y: 100 });
  pointer("pointermove", { button: -1, buttons, x: 160, y: 100 });
  pointer("pointerup", { button, buttons: 0, x: 160, y: 100 });
}

beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  // jsdom has no layout and no pointer capture; OrbitControls divides by clientHeight.
  Object.defineProperty(el, "clientHeight", { value: 400, configurable: true });
  Object.defineProperty(el, "clientWidth", { value: 400, configurable: true });
  Object.assign(el, {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
  });
  const camera = new PerspectiveCamera(40, 1, 0.5, 60);
  camera.position.set(0, 10, 12);
  controls = new OrbitControls(camera, el);
  configureOrbit(controls, onStart);
  controls.update();
  onStart.mockClear();
});

afterEach(() => {
  controls.dispose();
  el.remove();
});

describe("configureOrbit", () => {
  it("rotates with the right button, zooms with the middle, leaves left free, no pan", () => {
    expect(controls.mouseButtons.LEFT).toBeNull();
    expect(controls.mouseButtons.RIGHT).toBe(MOUSE.ROTATE);
    expect(controls.mouseButtons.MIDDLE).toBe(MOUSE.DOLLY);
    expect(controls.enablePan).toBe(false);
    expect(controls.enableDamping).toBe(false);
  });

  it("applies the camera limits", () => {
    expect(controls.minPolarAngle).toBe(ORBIT.minPolar);
    expect(controls.maxPolarAngle).toBe(ORBIT.maxPolar);
    expect(controls.minDistance).toBe(ORBIT.minDistance);
    expect(controls.maxDistance).toBe(ORBIT.maxDistance);
    expect(controls.rotateSpeed).toBe(ORBIT.rotateSpeed);
    expect(controls.target.toArray()).toEqual([0, 0, 0]);
  });

  it("keeps OrbitControls' touch defaults: one finger rotates, two dolly and pan", () => {
    expect(controls.touches.ONE).toBe(TOUCH.ROTATE);
    expect(controls.touches.TWO).toBe(TOUCH.DOLLY_PAN);
  });

  it("changes the azimuth on a right-button drag and reports start", () => {
    const before = controls.getAzimuthalAngle();
    drag(2);
    expect(Math.abs(controls.getAzimuthalAngle() - before)).toBeGreaterThan(0.1);
    expect(onStart).toHaveBeenCalled();
  });

  it("does not move the camera on a left-button drag", () => {
    const before = controls.getAzimuthalAngle();
    drag(0);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(before, 10);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("prevents the context menu so right-drag does not open it", () => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

import type { WebGLRenderer } from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOOK } from "../avatar";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { FADE_SECONDS } from "./transition";

const fake = vi.hoisted(() => ({
  built: [] as {
    dispose: ReturnType<typeof vi.fn>;
    greet: ReturnType<typeof vi.fn>;
    layout: ReturnType<typeof vi.fn>;
  }[],
  layouts: 0,
}));
vi.mock("./interior", () => ({
  preloadInterior: vi.fn(() => vi.fn()),
  buildInterior: vi.fn(() => {
    const room = {
      scene: {},
      camera: {},
      toneMapping: 4,
      toneMappingExposure: 1,
      dispose: vi.fn(),
      greet: vi.fn(),
      setAspect: vi.fn(),
      setLook: vi.fn(),
      update: vi.fn(),
      layout: vi.fn(() => ({
        board: { x: 0, y: 0, w: 1, h: 1 },
        npc: { x: fake.layouts++, y: 0 },
      })),
    };
    fake.built.push(room);
    return room;
  }),
}));

import { createSceneSwitch, type SceneSwitchDeps } from "./scene-switch";

const zone = LOBBY_ZONES[0] as LobbyZone;

function setup() {
  const events: string[] = [];
  const render = vi.fn();
  const deps: SceneSwitchDeps = {
    renderer: { render } as unknown as WebGLRenderer,
    host: document.createElement("div"),
    quality: "high",
    getLook: () => DEFAULT_LOOK,
    getSize: () => ({ w: 800, h: 600 }),
    onInterior: (info) => events.push(info ? `interior:${info.zoneId}` : "interior:null"),
    onLeave: (z) => events.push(`leave:${z.id}`),
  };
  return { sw: createSceneSwitch(deps), events, render, host: deps.host };
}

beforeEach(() => {
  fake.built.length = 0;
  fake.layouts = 0;
});

describe("createSceneSwitch", () => {
  it("builds the interior only at the swap, greets, and publishes its layout", () => {
    const { sw, events } = setup();
    sw.enter(zone);
    sw.step(FADE_SECONDS / 2);
    expect(fake.built).toHaveLength(0);
    sw.step(FADE_SECONDS);
    expect(fake.built).toHaveLength(1);
    expect(fake.built[0]?.greet).toHaveBeenCalled();
    expect(events).toEqual([`interior:${zone.id}`]);
    expect(sw.visible()).toBe("interior");
  });

  it("frees the interior on the swap back, telling the hall after it is gone", () => {
    const { sw, events } = setup();
    sw.enter(zone);
    sw.step(5);
    expect(sw.state.phase).toBe("interior");
    expect(sw.exit()).toBe(true);
    sw.step(FADE_SECONDS + 0.01);
    expect(fake.built[0]?.dispose).toHaveBeenCalledTimes(1);
    // The hall hears about it after the room is freed: onInterior(null), then onLeave.
    expect(events).toEqual([`interior:${zone.id}`, "interior:null", `leave:${zone.id}`]);
    expect(sw.zone).toBeNull();
    sw.step(1);
    expect(sw.state.phase).toBe("hall");
    expect(sw.locked).toBe(false);
  });

  it("a reversed enter never builds the room and calls neither hook", () => {
    const { sw, events } = setup();
    sw.enter(zone);
    sw.step(0.2);
    expect(sw.reverse()).toBe(true);
    sw.step(2);
    expect(fake.built).toHaveLength(0);
    expect(events).toEqual([]);
    expect(sw.state.phase).toBe("hall");
    expect(sw.zone).toBeNull();
  });

  it("dispose mid-fade frees the room and reports it gone", () => {
    const { sw, events, host } = setup();
    sw.enter(zone);
    sw.step(FADE_SECONDS + 0.01); // swapped, now fading in
    expect(sw.busy).toBe(true);
    sw.dispose();
    expect(fake.built[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toBe("interior:null");
    expect(host.children).toHaveLength(0);
  });

  it("resize republishes the layout while inside, and only then", () => {
    const { sw, events } = setup();
    sw.resize();
    expect(events).toEqual([]);
    sw.enter(zone);
    sw.step(5);
    sw.resize();
    expect(events).toEqual([`interior:${zone.id}`, `interior:${zone.id}`]);
    expect(fake.built[0]?.layout).toHaveBeenCalledTimes(2);
  });

  it("draws the interior with the renderer and ignores draw without one", () => {
    const { sw, render } = setup();
    sw.draw(0.1);
    expect(render).not.toHaveBeenCalled();
    sw.enter(zone);
    sw.step(5);
    sw.draw(0.1);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("draws the room with its own tone mapping and restores the hall's afterwards", () => {
    const seen: number[] = [];
    const renderer = {
      toneMapping: 0,
      toneMappingExposure: 1.3,
      render: vi.fn(function (this: { toneMapping: number }) {
        seen.push(this.toneMapping);
      }),
    };
    const sw = createSceneSwitch({
      renderer: renderer as unknown as WebGLRenderer,
      host: document.createElement("div"),
      quality: "high",
      getLook: () => DEFAULT_LOOK,
      getSize: () => ({ w: 800, h: 600 }),
      onLeave: () => undefined,
    });
    sw.enter(zone);
    sw.step(5);
    sw.draw(0.1);
    expect(seen).toEqual([4]);
    expect(renderer.toneMapping).toBe(0);
    expect(renderer.toneMappingExposure).toBe(1.3);
  });

  it("covers the screen while fading and clears it afterwards", () => {
    const { sw, host } = setup();
    const cover = host.firstElementChild as HTMLElement;
    sw.enter(zone);
    sw.step(FADE_SECONDS / 2);
    expect(cover.style.display).toBe("block");
    sw.step(5);
    expect(cover.style.display).toBe("none");
  });

  it("follows reduced motion changes", () => {
    const { sw } = setup();
    sw.setReduced(true);
    sw.enter(zone);
    expect(sw.state.reduced).toBe(true);
    sw.step(0.16);
    expect(sw.state.phase).toBe("fading-in");
    expect(sw.fly()).toBe(0);
  });
});

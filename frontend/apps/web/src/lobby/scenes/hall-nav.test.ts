import { describe, expect, it } from "vitest";
import { LOBBY_ZONES, zoneAt, type LobbyZone } from "../zones";
import { mayEnterZone } from "./hall-nav";

const ZONES: readonly LobbyZone[] = LOBBY_ZONES;

describe("mayEnterZone", () => {
  it("lets free walking and click-to-floor enter any pad", () => {
    expect(mayEnterZone("a", { target: false, destination: null })).toBe(true);
    expect(mayEnterZone("a", { target: true, destination: null })).toBe(true);
  });
  it("lets a requested walk act only on its destination", () => {
    expect(mayEnterZone("a", { target: true, destination: "a" })).toBe(true);
    expect(mayEnterZone("a", { target: true, destination: "b" })).toBe(false);
  });
  it("lets a zone entered after the walk ended act again", () => {
    expect(mayEnterZone("a", { target: false, destination: "b" })).toBe(true);
  });
});

describe("centre-to-centre walks", () => {
  // The player walks a straight line (steerAround only bends it round circles) between pad
  // centres; with the strict pad test no such line may run through a third pad.
  for (const a of ZONES) {
    for (const b of ZONES) {
      if (a.id >= b.id) continue;
      it(`${a.id} -> ${b.id} crosses no third pad`, () => {
        const crossed = new Set<string>();
        for (let i = 1; i < 200; i++) {
          const t = i / 200;
          const x = a.center[0] + (b.center[0] - a.center[0]) * t;
          const z = a.center[1] + (b.center[1] - a.center[1]) * t;
          const id = zoneAt(x, z, ZONES)?.id;
          if (id && id !== a.id && id !== b.id) crossed.add(id);
        }
        expect([...crossed]).toEqual([]);
      });
    }
  }
});

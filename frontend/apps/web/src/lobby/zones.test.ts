import { expect, it } from "vitest";
import { buildProp, padToWorld } from "./hall/props";
import { HALL, LOBBY_ZONES, validateLobbySearch, zoneAt, zoneHex, type LobbyZone } from "./zones";

const rect = (z: LobbyZone, pad = 0) => ({
  x0: z.center[0] - z.size[0] / 2 - pad,
  x1: z.center[0] + z.size[0] / 2 + pad,
  z0: z.center[1] - z.size[1] / 2 - pad,
  z1: z.center[1] + z.size[1] / 2 + pad,
});

it("has unique zone ids", () => {
  const ids = LOBBY_ZONES.map((z) => z.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it("keeps every pad inside the hall with a margin of one unit", () => {
  for (const z of LOBBY_ZONES) {
    const r = rect(z, 1);
    expect(r.x0).toBeGreaterThanOrEqual(-HALL.halfWidth);
    expect(r.x1).toBeLessThanOrEqual(HALL.halfWidth);
    expect(r.z0).toBeGreaterThanOrEqual(-HALL.halfDepth);
    expect(r.z1).toBeLessThanOrEqual(HALL.halfDepth);
  }
});

it("keeps pads apart by at least one unit", () => {
  for (const [i, a] of LOBBY_ZONES.entries()) {
    for (const b of LOBBY_ZONES.slice(i + 1)) {
      const ra = rect(a, 0.5);
      const rb = rect(b, 0.5);
      const overlap = ra.x0 < rb.x1 && rb.x0 < ra.x1 && ra.z0 < rb.z1 && rb.z0 < ra.z1;
      expect(overlap, `${a.id} vs ${b.id}`).toBe(false);
    }
  }
});

it("spawns the player outside every pad", () => {
  expect(zoneAt(0, 0)).toBeUndefined();
});

it("finds the zone under a point", () => {
  for (const z of LOBBY_ZONES) expect(zoneAt(z.center[0], z.center[1])?.id).toBe(z.id);
  expect(zoneAt(HALL.halfWidth, HALL.halfDepth)).toBeUndefined();
});

const NPC_R = 0.45;
const ALL: readonly LobbyZone[] = LOBBY_ZONES;

it("has an NPC on every pad except the leaderboard", () => {
  for (const z of ALL) {
    expect(z.npc !== undefined, z.id).toBe(z.id !== "bang-xep-hang");
    if (z.npc) expect(z.npc.greeting.length, z.id).toBeLessThanOrEqual(60);
  }
});

it("stands each NPC inside the pad, off the pad centre and clear of the props", () => {
  for (const z of ALL) {
    if (!z.npc) continue;
    const at = padToWorld(z, z.npc.spot[0], z.npc.spot[1]);
    const r = rect(z, -0.4);
    expect(at.x, z.id).toBeGreaterThanOrEqual(r.x0);
    expect(at.x, z.id).toBeLessThanOrEqual(r.x1);
    expect(at.z, z.id).toBeGreaterThanOrEqual(r.z0);
    expect(at.z, z.id).toBeLessThanOrEqual(r.z1);
    expect(Math.hypot(at.x - z.center[0], at.z - z.center[1]), z.id).toBeGreaterThanOrEqual(1.6);
    const prop = buildProp(z.prop, z);
    for (const o of prop.obstacles) {
      expect(Math.hypot(at.x - o.x, at.z - o.z), z.id).toBeGreaterThanOrEqual(o.r + NPC_R);
    }
    prop.dispose();
  }
});

it("gives every interior zone an NPC with quick questions and a board headline", () => {
  for (const z of ALL) {
    if (z.scene !== "interior") continue;
    expect(z.npc, z.id).toBeDefined();
    expect(z.npc?.lines?.length ?? 0, z.id).toBeGreaterThanOrEqual(2);
    expect(z.board?.headline, z.id).toBeTruthy();
  }
  expect(ALL.find((z) => z.id === "bang-xep-hang")?.scene).toBe("open");
});

it("gives every zone a unique non-empty short title and an icon", () => {
  const shorts = LOBBY_ZONES.map((z) => z.shortTitle);
  for (const s of shorts) expect(s.trim()).not.toBe("");
  expect(new Set(shorts).size).toBe(shorts.length);
  for (const z of LOBBY_ZONES) expect(z.icon).toBeTruthy();
});

it("formats the zone colour as a 6-digit hex", () => {
  expect(zoneHex({ color: 0x2f6f62 })).toBe("#2f6f62");
  expect(zoneHex({ color: 0x00ff0a })).toBe("#00ff0a");
});

it("accepts known zone ids in the lobby search and drops the rest", () => {
  for (const z of LOBBY_ZONES) expect(validateLobbySearch({ khu: z.id })).toEqual({ khu: z.id });
  expect(validateLobbySearch({ khu: "nope" })).toEqual({});
  expect(validateLobbySearch({ khu: 3 })).toEqual({});
  expect(validateLobbySearch({})).toEqual({});
});

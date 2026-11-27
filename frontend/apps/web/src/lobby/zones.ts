/**
 * The lobby's areas, declared as data. Both lobby views read this list:
 * - the simple (2D) view renders one section per zone, in this order;
 * - the 3D hall lays a floor pad, a decoration (`prop`) and a floating label per zone, and opens
 *   the zone's panel when the player walks onto the pad.
 *
 * To add an area: append an entry here, then register its panel in `zone-panels.tsx` (the
 * `Record<ZoneId, …>` there fails to typecheck until you do). Pick a free spot on the floor
 * (`zones.test.ts` checks that pads stay inside the hall and do not overlap) and one of the
 * existing `prop` kinds, or add a new kind in `hall/props.ts`.
 *
 * A zone may also have an `npc`: a staff character standing on the pad (see `hall/npc.ts`).
 *
 * Kept free of React and three.js so either side can import it cheaply.
 */

/** Decoration the 3D hall builds on a zone's pad. */
export type ZoneProp = "tables" | "portals" | "podium" | "screens" | "kiosk" | "wardrobe";

/** Who stands guard on a pad; `hall/npc.ts` must build a look and accessories for each role. */
export type NpcRole = "le-tan" | "trong-tai" | "binh-luan" | "ban-hang" | "tho-may";

export interface ZoneNpc {
  readonly role: NpcRole;
  /** Shown on the greeting bubble, e.g. "Tiếp tân Mai". */
  readonly name: string;
  /** Short Vietnamese line shown when the player arrives. */
  readonly greeting: string;
  /** (x, z) in the pad's prop frame: same local frame as `hall/props.ts` (back = local −z). */
  readonly spot: readonly [number, number];
}

export interface LobbyZone {
  /** Stable id; also the DOM id suffix of the zone's section in the simple view. */
  readonly id: string;
  /** Short name shown on the floating label and as the panel heading. */
  readonly title: string;
  /** One line under the title. */
  readonly summary: string;
  /** Pad colour in the 3D hall (0xRRGGBB). */
  readonly color: number;
  /** Pad centre on the floor, world units (x, z). The hall spans |x| ≤ HALL.halfWidth etc. */
  readonly center: readonly [number, number];
  /** Pad size, world units (width along x, depth along z). */
  readonly size: readonly [number, number];
  readonly prop: ZoneProp;
  readonly npc?: ZoneNpc;
}

/** Walkable floor: a rectangle centred on the origin. The player spawns at the origin. */
export const HALL = { halfWidth: 19, halfDepth: 15 } as const;

export const LOBBY_ZONES = [
  {
    id: "ghep-tran",
    title: "Ghép trận",
    summary: "Tìm đối thủ: Đơn, Đôi hoặc Rank.",
    color: 0x2f6f62,
    center: [0, -10],
    size: [10, 6],
    prop: "portals",
    npc: {
      role: "le-tan",
      name: "Tiếp tân Mai",
      greeting: "Chào bạn! Chọn một cổng để tìm đối thủ nhé.",
      spot: [-3.6, 0.8],
    },
  },
  {
    id: "phong-game",
    title: "Phòng game",
    summary: "Tạo phòng riêng hoặc vào phòng bằng mã.",
    color: 0x6b4a2f,
    center: [-12, -7],
    size: [9, 7],
    prop: "tables",
    npc: {
      role: "trong-tai",
      name: "Trọng tài Hùng",
      greeting: "Tạo phòng riêng hoặc nhập mã để vào bàn nào!",
      spot: [3.6, 1.2],
    },
  },
  {
    id: "bang-xep-hang",
    title: "Bảng xếp hạng",
    summary: "Top Elo và rank mùa.",
    color: 0x7a6328,
    center: [12, -7],
    size: [9, 7],
    prop: "podium",
  },
  {
    id: "khan-dai",
    title: "Khán đài",
    summary: "Các ván đang diễn ra.",
    color: 0x34506e,
    center: [-12, 7],
    size: [9, 7],
    prop: "screens",
    npc: {
      role: "binh-luan",
      name: "Bình luận viên Nam",
      greeting: "Ván hay đang diễn ra, vào xem cùng mình nhé!",
      spot: [0, -2.2],
    },
  },
  {
    id: "cua-hang",
    title: "Cửa hàng",
    summary: "Bộ quân, bàn cờ và bộ sưu tập.",
    color: 0x6e3448,
    center: [12, 7],
    size: [9, 7],
    prop: "kiosk",
    npc: {
      role: "ban-hang",
      name: "Cô Lan bán hàng",
      greeting: "Xin chào! Bộ quân và bàn cờ mới đang chờ bạn.",
      spot: [3.3, -1.6],
    },
  },
  {
    id: "phong-thay-do",
    title: "Phòng thay đồ",
    summary: "Chọn nhân vật và trang phục.",
    color: 0x4f3f6e,
    center: [0, 10],
    size: [8, 5],
    prop: "wardrobe",
    npc: {
      role: "tho-may",
      name: "Thợ may Tâm",
      greeting: "Để tôi chỉnh lại bộ đồ cho vừa vặn nhé!",
      spot: [2.4, -0.4],
    },
  },
] as const satisfies readonly LobbyZone[];

export type ZoneId = (typeof LOBBY_ZONES)[number]["id"];

/** The zone whose pad contains (x, z), if any. Pads never overlap, so at most one matches. */
export function zoneAt(x: number, z: number, zones: readonly LobbyZone[] = LOBBY_ZONES) {
  return zones.find(
    (zone) =>
      Math.abs(x - zone.center[0]) <= zone.size[0] / 2 &&
      Math.abs(z - zone.center[1]) <= zone.size[1] / 2,
  );
}

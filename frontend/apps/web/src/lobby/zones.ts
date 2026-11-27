/**
 * The lobby's areas, declared as data. Two things read this list:
 * - the 3D hall lays a floor pad, a decoration (`prop`) and a floating label per zone, and opens
 *   the zone's panel when the player walks onto the pad;
 * - the top menu and the phone tab bar (`zone-nav.tsx`) render one item per zone, in this order,
 *   with the same title, colour and icon.
 *
 * To add an area: append an entry here (including `icon` and `shortTitle`), then register its
 * panel in `zone-panels.tsx` and its icon in `zone-icons.ts` (the `Record`s there fail to
 * typecheck until you do). Pick a free spot on the floor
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
  /** Quick questions in the NPC's dialog (interior scenes): `ask` is the button, `reply` the answer. */
  readonly lines?: readonly { readonly ask: string; readonly reply: string }[];
  /** (x, z) in the pad's prop frame: same local frame as `hall/props.ts` (back = local −z). */
  readonly spot: readonly [number, number];
}
/** Icon name of a zone; mapped to a component in `zone-icons.ts`. */
export type ZoneIcon = "swords" | "door" | "trophy" | "eye" | "store" | "shirt";

export interface LobbyZone {
  /** Stable id; also the value of the `?khu=` search param on the lobby route. */
  readonly id: string;
  /** Short name shown on the floating label, in the menu and as the panel heading. */
  readonly title: string;
  /** Compact label for narrow menus (desktop menu below xl, phone tab bar). */
  readonly shortTitle: string;
  /** Icon on the floating label and in the menu. */
  readonly icon: ZoneIcon;
  /** The zone's own full page, if it has one (the menu opens it for guests). */
  readonly page?: "/bang-xep-hang" | "/xem" | "/cua-hang";
  /** One line under the title. */
  readonly summary: string;
  /** Pad colour in the 3D hall (0xRRGGBB). */
  readonly color: number;
  /** Pad centre on the floor, world units (x, z). The hall spans |x| ≤ HALL.halfWidth etc. */
  readonly center: readonly [number, number];
  /** Pad size, world units (width along x, depth along z). */
  readonly size: readonly [number, number];
  readonly prop: ZoneProp;
  /**
   * How entering the zone looks in the 3D hall: "interior" fades to a room of its own (see
   * `scenes/interior.ts`, needs an `npc`); "open" stays in the hall and just moves the camera in.
   */
  readonly scene: "interior" | "open";
  readonly npc?: ZoneNpc;
  /** Text shown on the electronic board of an interior scene, under the zone title. */
  readonly board?: { readonly headline: string };
}

/** Walkable floor: a rectangle centred on the origin. The player spawns at the origin. */
export const HALL = { halfWidth: 19, halfDepth: 15 } as const;

export const LOBBY_ZONES = [
  {
    id: "ghep-tran",
    title: "Ghép trận",
    shortTitle: "Ghép trận",
    icon: "swords",
    summary: "Tìm đối thủ: Đơn, Đôi hoặc Rank.",
    color: 0x2f6f62,
    center: [0, -10],
    size: [10, 6],
    prop: "portals",
    scene: "interior",
    board: { headline: "Tìm đối thủ ngay" },
    npc: {
      role: "le-tan",
      name: "Tiếp tân Mai",
      greeting: "Chào bạn! Chọn một cổng để tìm đối thủ nhé.",
      spot: [-3.6, 0.8],
      lines: [
        {
          ask: "Có những chế độ nào?",
          reply:
            "Đơn để tìm đối thủ nhanh, Rank để tính điểm xếp hạng mùa. Bạn chọn ngay trong bảng.",
        },
        {
          ask: "Rank khác Đơn thế nào?",
          reply: "Rank tính Elo và điểm mùa, nên thắng hay thua đều ảnh hưởng thứ hạng của bạn.",
        },
        {
          ask: "Chờ lâu thì sao?",
          reply: "Cứ để bảng mở, có đối thủ là vào ván ngay. Muốn thôi thì bấm huỷ trong bảng.",
        },
      ],
    },
  },
  {
    id: "phong-game",
    title: "Phòng game",
    shortTitle: "Phòng game",
    icon: "door",
    summary: "Tạo phòng riêng hoặc vào phòng bằng mã.",
    color: 0x6b4a2f,
    center: [-12, -7],
    size: [9, 7],
    prop: "tables",
    scene: "interior",
    board: { headline: "Tạo phòng, vào bằng mã" },
    npc: {
      role: "trong-tai",
      name: "Trọng tài Hùng",
      greeting: "Tạo phòng riêng hoặc nhập mã để vào bàn nào!",
      spot: [3.6, 1.2],
      lines: [
        {
          ask: "Tạo phòng thế nào?",
          reply: "Mở bảng, chọn thể thức rồi tạo phòng. Bạn sẽ có mã để gửi cho bạn bè.",
        },
        {
          ask: "Vào phòng bằng mã ra sao?",
          reply: "Nhập mã phòng vào ô trong bảng rồi bấm vào là được.",
        },
      ],
    },
  },
  {
    id: "bang-xep-hang",
    title: "Bảng xếp hạng",
    shortTitle: "Xếp hạng",
    icon: "trophy",
    page: "/bang-xep-hang",
    summary: "Top Elo và rank mùa.",
    color: 0x7a6328,
    center: [12, -7],
    size: [9, 7],
    prop: "podium",
    scene: "open",
  },
  {
    id: "khan-dai",
    title: "Khán đài",
    shortTitle: "Khán đài",
    icon: "eye",
    page: "/xem",
    summary: "Các ván đang diễn ra.",
    color: 0x34506e,
    center: [-12, 7],
    size: [9, 7],
    prop: "screens",
    scene: "interior",
    board: { headline: "Ván đang diễn ra" },
    npc: {
      role: "binh-luan",
      name: "Bình luận viên Nam",
      greeting: "Ván hay đang diễn ra, vào xem cùng mình nhé!",
      spot: [0, -2.2],
      lines: [
        {
          ask: "Xem được ván nào?",
          reply: "Mọi ván đang diễn ra đều hiện trong bảng. Bấm vào ván nào là vào xem ván đó.",
        },
        {
          ask: "Xem có ảnh hưởng ván không?",
          reply: "Không. Khán giả chỉ xem, không can thiệp được vào ván cờ.",
        },
      ],
    },
  },
  {
    id: "cua-hang",
    title: "Cửa hàng",
    shortTitle: "Cửa hàng",
    icon: "store",
    page: "/cua-hang",
    summary: "Bộ quân, bàn cờ và bộ sưu tập.",
    color: 0x6e3448,
    center: [12, 7],
    size: [9, 7],
    prop: "kiosk",
    scene: "interior",
    board: { headline: "Bộ quân và bàn cờ mới" },
    npc: {
      role: "ban-hang",
      name: "Cô Lan bán hàng",
      greeting: "Xin chào! Bộ quân và bàn cờ mới đang chờ bạn.",
      spot: [3.3, -1.6],
      lines: [
        {
          ask: "Ở đây có gì?",
          reply: "Bộ quân, bàn cờ và các món sưu tập để bạn tuỳ biến ván đấu.",
        },
        {
          ask: "Mua xong dùng ở đâu?",
          reply: "Món đã mua nằm trong bộ sưu tập của bạn, chọn là dùng được khi chơi.",
        },
      ],
    },
  },
  {
    id: "phong-thay-do",
    title: "Phòng thay đồ",
    shortTitle: "Thay đồ",
    icon: "shirt",
    summary: "Chọn nhân vật và trang phục.",
    color: 0x4f3f6e,
    center: [0, 10],
    size: [8, 5],
    prop: "wardrobe",
    scene: "interior",
    board: { headline: "Chọn dáng, đổi phong cách" },
    npc: {
      role: "tho-may",
      name: "Thợ may Tâm",
      greeting: "Để tôi chỉnh lại bộ đồ cho vừa vặn nhé!",
      spot: [2.4, -0.4],
      lines: [
        {
          ask: "Đổi trang phục thế nào?",
          reply: "Chọn dáng người, bộ đồ và màu trong bảng, nhân vật đổi ngay.",
        },
        {
          ask: "Người khác có thấy không?",
          reply: "Có. Ngoại hình được lưu lại, và hiện trên bục nếu bạn lọt top 3.",
        },
      ],
    },
  },
] as const satisfies readonly LobbyZone[];

export type ZoneId = (typeof LOBBY_ZONES)[number]["id"];

/** The zone whose pad contains (x, z), if any (the pad's edge itself is outside). Pads never overlap, so at most one matches. */
export function zoneAt(x: number, z: number, zones: readonly LobbyZone[] = LOBBY_ZONES) {
  return zones.find(
    (zone) =>
      Math.abs(x - zone.center[0]) < zone.size[0] / 2 &&
      Math.abs(z - zone.center[1]) < zone.size[1] / 2,
  );
}

/** The zone's colour as a CSS hex string ("#rrggbb"). */
export function zoneHex(zone: Pick<LobbyZone, "color">): string {
  return `#${zone.color.toString(16).padStart(6, "0")}`;
}

export function isZoneId(v: unknown): v is ZoneId {
  return typeof v === "string" && LOBBY_ZONES.some((z) => z.id === v);
}

/** Search params of the lobby route: `khu` is the zone whose panel is open. */
export function validateLobbySearch(s: Record<string, unknown>): { khu?: ZoneId } {
  return isZoneId(s.khu) ? { khu: s.khu } : {};
}

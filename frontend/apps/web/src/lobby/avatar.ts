import { create } from "@bufbuild/protobuf";
import { useMutation, useTransport } from "@connectrpc/connect-query";
import {
  AccountService,
  AvatarAppearanceSchema,
  GetMeResponseSchema,
  type AvatarAppearance,
} from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useMe } from "@/lib/auth";
import { queryKeys } from "@/lib/query-keys";

/**
 * The player's lobby character: body model, outfit and colours. Saved per user in localStorage
 * and mirrored to the server (`useAvatarLook`). The 3D hall builds the character procedurally from this; the wardrobe
 * panel edits it. Kept free of three.js.
 */

export type BodyType = "nam" | "nu";
export type OutfitId = "thuong-phuc" | "the-thao" | "le-phuc" | "hoang-gia";

export interface AvatarLook {
  body: BodyType;
  outfit: OutfitId;
  /** CSS hex colours "#rrggbb". */
  colors: { top: string; bottom: string; hair: string; skin: string };
}

export interface Outfit {
  id: OutfitId;
  label: string;
  /** Colours applied when the player picks this outfit. */
  colors: { top: string; bottom: string };
}

export const BODIES: readonly { id: BodyType; label: string }[] = [
  { id: "nam", label: "Nam" },
  { id: "nu", label: "Nữ" },
];

/**
 * Garment shapes per outfit (built in `hall/character.ts`):
 * - thuong-phuc: shirt + trousers (nữ: shirt + knee skirt);
 * - the-thao: short-sleeve top with a stripe + shorts;
 * - le-phuc: long coat to the knees over trousers;
 * - hoang-gia: tunic + trousers + cape and a small crown.
 */
export const OUTFITS: readonly Outfit[] = [
  { id: "thuong-phuc", label: "Thường phục", colors: { top: "#3d7a6c", bottom: "#2b3440" } },
  { id: "the-thao", label: "Thể thao", colors: { top: "#d8553f", bottom: "#f1ede4" } },
  { id: "le-phuc", label: "Lễ phục", colors: { top: "#1f2a3a", bottom: "#1a1d24" } },
  { id: "hoang-gia", label: "Hoàng gia", colors: { top: "#6a2c3e", bottom: "#d9c8a3" } },
];

export const TOP_COLORS = [
  "#3d7a6c",
  "#d8553f",
  "#1f2a3a",
  "#6a2c3e",
  "#e0b44c",
  "#4a64b8",
  "#f1ede4",
];
export const BOTTOM_COLORS = ["#2b3440", "#f1ede4", "#1a1d24", "#d9c8a3", "#5b4636", "#36553f"];
export const HAIR_COLORS = ["#1c1714", "#4a2f1d", "#8a5a2b", "#d6b26e", "#b8b2a8", "#7a2f2a"];
export const SKIN_COLORS = ["#f2d3b3", "#e3b48d", "#c68b5e", "#8d5a3b"];

/** Vietnamese names of the palette colours, for accessible swatch labels. */
export const COLOR_NAMES: Readonly<Record<string, string>> = {
  "#3d7a6c": "Xanh ngọc",
  "#d8553f": "Đỏ cam",
  "#1f2a3a": "Xanh than",
  "#6a2c3e": "Đỏ rượu",
  "#e0b44c": "Vàng",
  "#4a64b8": "Xanh dương",
  "#f1ede4": "Trắng ngà",
  "#2b3440": "Xám than",
  "#1a1d24": "Đen",
  "#d9c8a3": "Be",
  "#5b4636": "Nâu",
  "#36553f": "Xanh rêu",
  "#1c1714": "Đen",
  "#4a2f1d": "Nâu sẫm",
  "#8a5a2b": "Nâu sáng",
  "#d6b26e": "Vàng hoe",
  "#b8b2a8": "Bạc",
  "#7a2f2a": "Đỏ nâu",
  "#f2d3b3": "Sáng",
  "#e3b48d": "Trung bình",
  "#c68b5e": "Ngăm",
  "#8d5a3b": "Sẫm",
};

export const DEFAULT_LOOK: AvatarLook = {
  body: "nam",
  outfit: "thuong-phuc",
  colors: { top: "#3d7a6c", bottom: "#2b3440", hair: "#1c1714", skin: "#e3b48d" },
};

const KEY_PREFIX = "monarch.lobbyAvatar.";
const HEX = /^#[0-9a-f]{6}$/i;

/** Parses a stored look; anything malformed falls back field by field to the default. */
export function parseLook(raw: unknown): AvatarLook {
  if (!raw || typeof raw !== "object") return DEFAULT_LOOK;
  const r = raw as Record<string, unknown>;
  const c = (r.colors && typeof r.colors === "object" ? r.colors : {}) as Record<string, unknown>;
  const color = (k: keyof AvatarLook["colors"]) => {
    const v = c[k];
    return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : DEFAULT_LOOK.colors[k];
  };
  return {
    body: BODIES.some((b) => b.id === r.body) ? (r.body as BodyType) : DEFAULT_LOOK.body,
    outfit: OUTFITS.some((o) => o.id === r.outfit) ? (r.outfit as OutfitId) : DEFAULT_LOOK.outfit,
    colors: {
      top: color("top"),
      bottom: color("bottom"),
      hair: color("hair"),
      skin: color("skin"),
    },
  };
}

/** The look with `outfit` chosen and its colours applied (hair and skin kept). */
export function withOutfit(look: AvatarLook, outfit: OutfitId): AvatarLook {
  const preset = OUTFITS.find((o) => o.id === outfit);
  if (!preset) return look;
  return { ...look, outfit, colors: { ...look.colors, ...preset.colors } };
}

// One cache entry per user id so every subscriber sees the same object until it changes.
const cache = new Map<string, AvatarLook>();
const listeners = new Set<() => void>();

export function loadLook(userId: string): AvatarLook {
  const hit = cache.get(userId);
  if (hit) return hit;
  let look = DEFAULT_LOOK;
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + userId);
    if (raw) look = parseLook(JSON.parse(raw));
  } catch {
    // Blocked storage or bad JSON: use the default.
  }
  cache.set(userId, look);
  return look;
}

export function saveLook(userId: string, look: AvatarLook): void {
  const clean = parseLook(look);
  cache.set(userId, clean);
  try {
    window.localStorage.setItem(KEY_PREFIX + userId, JSON.stringify(clean));
  } catch {
    // Storage may be blocked (private mode); the choice then lasts for this page only.
  }
  listeners.forEach((l) => l());
}

/** Test helper: forget cached looks. */
export function resetLookCache(): void {
  cache.clear();
}

export function hasStoredLook(userId: string): boolean {
  try {
    return window.localStorage.getItem(KEY_PREFIX + userId) !== null;
  } catch {
    return false;
  }
}

/** Server message -> look. Unset means the player never chose one. */
export function lookFromProto(a: AvatarAppearance | undefined): AvatarLook | undefined {
  if (!a) return undefined;
  return parseLook({
    body: a.body,
    outfit: a.outfit,
    colors: { top: a.topColor, bottom: a.bottomColor, hair: a.hairColor, skin: a.skinColor },
  });
}

export function lookToProto(look: AvatarLook): AvatarAppearance {
  return create(AvatarAppearanceSchema, {
    body: look.body,
    outfit: look.outfit,
    topColor: look.colors.top,
    bottomColor: look.colors.bottom,
    hairColor: look.colors.hair,
    skinColor: look.colors.skin,
  });
}

export function sameLook(a: AvatarLook, b: AvatarLook): boolean {
  return (
    a.body === b.body &&
    a.outfit === b.outfit &&
    a.colors.top === b.colors.top &&
    a.colors.bottom === b.colors.bottom &&
    a.colors.hair === b.colors.hair &&
    a.colors.skin === b.colors.skin
  );
}

// Writes in flight per user, and users whose old local look was already pushed this page load.
const pending = new Map<string, number>();
const migrated = new Set<string>();

/** Test helper: forget pending writes and migrations. */
export function resetLookSync(): void {
  pending.clear();
  migrated.clear();
}

const pendingOf = (userId: string) => pending.get(userId) ?? 0;
const bump = (userId: string, by: number) =>
  pending.set(userId, Math.max(0, pendingOf(userId) + by));

export interface LookSync {
  /** The last save to the server failed (the local look is kept). */
  isError: boolean;
  isSaving: boolean;
}

/**
 * The signed-in player's look and a setter that saves it, locally at once and to the server.
 * The local cache drives the UI; the server value is copied into it when no write is pending.
 * `userId` "" means signed out.
 */
export function useAvatarLook(userId: string): [AvatarLook, (look: AvatarLook) => void, LookSync] {
  const look = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => (userId ? loadLook(userId) : DEFAULT_LOOK),
  );
  const { me } = useMe();
  const queryClient = useQueryClient();
  const transport = useTransport();
  const save = useMutation(AccountService.method.setAppearance, {
    // An in-flight `me` refetch must not land after the response and undo the save.
    onMutate: () => queryClient.cancelQueries({ queryKey: queryKeys.me(transport) }),
  });
  const { mutate } = save;
  const push = useCallback(
    (uid: string, value: AvatarLook) => {
      bump(uid, 1);
      mutate(
        { appearance: lookToProto(value) },
        {
          onSuccess: (res) => {
            bump(uid, -1);
            if (pendingOf(uid) === 0 && res.me) {
              queryClient.setQueryData(
                queryKeys.me(transport),
                create(GetMeResponseSchema, { me: res.me }),
              );
            }
          },
          onError: () => bump(uid, -1),
        },
      );
    },
    [mutate, queryClient, transport],
  );

  const meId = me?.user?.id;
  const serverLook = me?.appearance;
  useEffect(() => {
    if (!userId || meId !== userId) return;
    const fromServer = lookFromProto(serverLook);
    if (fromServer) {
      if (pendingOf(userId) === 0 && !sameLook(fromServer, loadLook(userId))) {
        saveLook(userId, fromServer);
      }
      return;
    }
    // Nothing on the server yet: push an older, locally stored look once.
    if (pendingOf(userId) === 0 && !migrated.has(userId) && hasStoredLook(userId)) {
      migrated.add(userId);
      push(userId, loadLook(userId));
    }
  }, [userId, meId, serverLook, push]);

  const set = useCallback(
    (next: AvatarLook) => {
      if (!userId) return;
      saveLook(userId, next);
      push(userId, parseLook(next));
    },
    [userId, push],
  );
  return [look, set, { isError: save.isError, isSaving: save.isPending }];
}

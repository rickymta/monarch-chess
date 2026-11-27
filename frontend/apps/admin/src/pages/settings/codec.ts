import type { JsonValue } from "@bufbuild/protobuf";

/** Largest value the backend accepts for an integer setting. */
const MAX_INT = 2 ** 31;

export type TimeControlRow = { minutes: string; increment: string };
export type LevelRewardRow = { level: string; itemId: string };
/** Season tier keys in display order (Pawn has no reward). */
export const SEASON_TIERS = [
  ["ma", "Mã"],
  ["tuong", "Tượng"],
  ["xe", "Xe"],
  ["hau", "Hậu"],
  ["vua", "Vua"],
] as const;
export type SeasonRewards = Record<(typeof SEASON_TIERS)[number][0], string>;

const asArray = (v: JsonValue | undefined): JsonValue[] => (Array.isArray(v) ? v : []);
const asObject = (v: JsonValue | undefined): Record<string, JsonValue> =>
  v && typeof v === "object" && !Array.isArray(v) ? v : {};

export function decodeInt(v: JsonValue | undefined): string {
  return typeof v === "number" ? String(v) : "";
}

export function encodeInt(s: string): number {
  return Number(s);
}

/** Error text for an integer field, or undefined when valid. */
export function intError(s: string, min: number): string | undefined {
  const n = Number(s);
  if (s.trim() === "" || !Number.isInteger(n) || n < min || n > MAX_INT) {
    return `Nhập số nguyên từ ${min} đến ${MAX_INT.toLocaleString("vi-VN")}.`;
  }
  return undefined;
}

export function decodeTimeControls(v: JsonValue | undefined): TimeControlRow[] {
  return asArray(v).map((e) => {
    const o = asObject(e);
    return {
      minutes: String((typeof o.initial_seconds === "number" ? o.initial_seconds : 0) / 60),
      increment: decodeInt(o.increment_seconds) || "0",
    };
  });
}

const seconds = (minutes: string) => Math.round(Number(minutes) * 60);
/** True when minutes is a whole number of seconds (tolerates float noise like 4.1 * 60). */
const wholeSeconds = (minutes: number) => Math.abs(minutes * 60 - Math.round(minutes * 60)) < 1e-6;

export function encodeTimeControls(rows: TimeControlRow[]): JsonValue {
  return rows.map((r) => ({
    initial_seconds: seconds(r.minutes),
    increment_seconds: Number(r.increment),
  }));
}

/** Mirrors the backend: non-empty, no 0+0, no duplicates, whole seconds. */
export function timeControlsError(rows: TimeControlRow[]): string | undefined {
  if (rows.length === 0) return "Cần ít nhất một thể thức.";
  const seen = new Set<string>();
  for (const r of rows) {
    const m = Number(r.minutes);
    if (
      r.minutes.trim() === "" ||
      !Number.isFinite(m) ||
      m < 0 ||
      !wholeSeconds(m) ||
      m * 60 > MAX_INT
    ) {
      return "Số phút phải là số không âm, chính xác đến từng giây.";
    }
    if (intError(r.increment, 0)) return "Giây cộng thêm phải là số nguyên không âm.";
    if (seconds(r.minutes) === 0 && Number(r.increment) === 0)
      return "Thể thức không thể là 0 phút + 0 giây.";
    const key = `${seconds(r.minutes)}+${Number(r.increment)}`;
    if (seen.has(key)) return "Có thể thức trùng nhau.";
    seen.add(key);
  }
  return undefined;
}

export function decodeLevelRewards(v: JsonValue | undefined): LevelRewardRow[] {
  return asArray(v).map((e) => {
    const o = asObject(e);
    return { level: decodeInt(o.level), itemId: typeof o.item_id === "string" ? o.item_id : "" };
  });
}

export function encodeLevelRewards(rows: LevelRewardRow[]): JsonValue {
  return rows.map((r) => ({ level: Number(r.level), item_id: r.itemId }));
}

/** Mirrors the backend: level >= 2, unique, every row has an item. */
export function levelRewardsError(rows: LevelRewardRow[]): string | undefined {
  const seen = new Set<number>();
  for (const r of rows) {
    if (intError(r.level, 2)) return "Level phải là số nguyên từ 2 trở lên.";
    if (!r.itemId) return "Mỗi level cần chọn một vật phẩm.";
    const n = Number(r.level);
    if (seen.has(n)) return `Level ${n} bị trùng.`;
    seen.add(n);
  }
  return undefined;
}

export function decodeSeasonRewards(v: JsonValue | undefined): SeasonRewards {
  const o = asObject(v);
  const out = { ma: "", tuong: "", xe: "", hau: "", vua: "" } satisfies SeasonRewards;
  for (const [tier] of SEASON_TIERS) {
    const item = o[tier];
    if (typeof item === "string") out[tier] = item;
  }
  return out;
}

export function encodeSeasonRewards(r: SeasonRewards): JsonValue {
  const out: Record<string, string> = {};
  for (const [tier] of SEASON_TIERS) if (r[tier]) out[tier] = r[tier];
  return out;
}

/** Banned words as one word per line. */
export function decodeBannedWords(v: JsonValue | undefined): string {
  return asArray(v)
    .filter((w): w is string => typeof w === "string")
    .join("\n");
}

/** Trims every line, drops blanks and duplicates (first occurrence wins). */
export function encodeBannedWords(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const w = line.trim();
    if (w) seen.add(w);
  }
  return [...seen];
}

export const MAX_BANNED_WORDS = 500;
export const MAX_BANNED_WORD_LENGTH = 40;

/** Mirrors the backend: at most 500 words of 1-40 characters. */
export function bannedWordsError(words: string[]): string | undefined {
  if (words.length > MAX_BANNED_WORDS) return `Tối đa ${MAX_BANNED_WORDS} từ cấm.`;
  if (words.some((w) => [...w].length > MAX_BANNED_WORD_LENGTH))
    return `Mỗi từ cấm tối đa ${MAX_BANNED_WORD_LENGTH} ký tự.`;
  return undefined;
}

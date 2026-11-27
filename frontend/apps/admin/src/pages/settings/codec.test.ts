import { bannedWordsError, decodeBannedWords, encodeBannedWords } from "./codec";
import {
  decodeInt,
  decodeLevelRewards,
  decodeSeasonRewards,
  decodeTimeControls,
  encodeInt,
  encodeLevelRewards,
  encodeSeasonRewards,
  encodeTimeControls,
  intError,
  levelRewardsError,
  timeControlsError,
} from "./codec";

describe("settings codec", () => {
  it("round-trips time controls (minutes <-> seconds)", () => {
    const json = [
      { initial_seconds: 60, increment_seconds: 0 },
      { initial_seconds: 180, increment_seconds: 2 },
      { initial_seconds: 30, increment_seconds: 1 },
    ];
    const rows = decodeTimeControls(json);
    expect(rows).toEqual([
      { minutes: "1", increment: "0" },
      { minutes: "3", increment: "2" },
      { minutes: "0.5", increment: "1" },
    ]);
    expect(encodeTimeControls(rows)).toEqual(json);
  });

  it("round-trips seconds that are not whole or half minutes", () => {
    for (const sec of [246, 123, 250, 61, 3599]) {
      const json = [{ initial_seconds: sec, increment_seconds: 0 }];
      const rows = decodeTimeControls(json);
      expect(timeControlsError(rows)).toBeUndefined();
      expect(encodeTimeControls(rows)).toEqual(json);
    }
  });

  it("rejects 0+0, duplicates and fractional seconds in time controls", () => {
    expect(timeControlsError([{ minutes: "0", increment: "0" }])).toMatch(/0 phút \+ 0 giây/);
    expect(
      timeControlsError([
        { minutes: "3", increment: "2" },
        { minutes: "3", increment: "2" },
      ]),
    ).toMatch(/trùng/);
    expect(timeControlsError([{ minutes: "1.001", increment: "0" }])).toBeDefined();
    expect(timeControlsError([])).toBeDefined();
    expect(
      timeControlsError([
        { minutes: "3", increment: "2" },
        { minutes: "5", increment: "0" },
      ]),
    ).toBeUndefined();
  });

  it("round-trips integers and validates the bound", () => {
    expect(decodeInt(30)).toBe("30");
    expect(decodeInt(undefined)).toBe("");
    expect(encodeInt("45")).toBe(45);
    expect(intError("-1", 0)).toBeDefined();
    expect(intError("1.5", 0)).toBeDefined();
    expect(intError("", 0)).toBeDefined();
    expect(intError("0", 1)).toBeDefined();
    expect(intError("0", 0)).toBeUndefined();
    expect(intError("3000000000", 0)).toBeDefined();
  });

  it("round-trips level rewards and flags duplicates / level < 2 / missing item", () => {
    const json = [
      { level: 5, item_id: "a" },
      { level: 10, item_id: "b" },
    ];
    const rows = decodeLevelRewards(json);
    expect(rows).toEqual([
      { level: "5", itemId: "a" },
      { level: "10", itemId: "b" },
    ]);
    expect(encodeLevelRewards(rows)).toEqual(json);
    expect(levelRewardsError(rows)).toBeUndefined();
    expect(levelRewardsError([...rows, { level: "5", itemId: "c" }])).toMatch(/trùng/);
    expect(levelRewardsError([{ level: "1", itemId: "a" }])).toMatch(/2/);
    expect(levelRewardsError([{ level: "3", itemId: "" }])).toBeDefined();
  });

  it("round-trips season rewards and drops empty tiers", () => {
    const json = { ma: "x", vua: "y" };
    const d = decodeSeasonRewards(json);
    expect(d).toEqual({ ma: "x", tuong: "", xe: "", hau: "", vua: "y" });
    expect(encodeSeasonRewards(d)).toEqual(json);
    expect(encodeSeasonRewards(decodeSeasonRewards({}))).toEqual({});
  });
});

describe("chat settings codec", () => {
  it("decodes banned words one per line and tolerates a missing key", () => {
    expect(decodeBannedWords(["a", "b"])).toBe("a\nb");
    expect(decodeBannedWords(undefined)).toBe("");
  });

  it("trims, drops blanks and dedupes on encode", () => {
    expect(encodeBannedWords("  foo \n\nbar\r\nfoo\n   \nbaz")).toEqual(["foo", "bar", "baz"]);
  });

  it("validates count and length", () => {
    expect(bannedWordsError(["ok"])).toBeUndefined();
    expect(bannedWordsError(["x".repeat(41)])).toMatch(/40/);
    expect(bannedWordsError(Array.from({ length: 501 }, (_, i) => `w${i}`))).toMatch(/500/);
  });
});

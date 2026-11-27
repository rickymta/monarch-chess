import { beforeEach, expect, it } from "vitest";
import {
  DEFAULT_LOOK,
  OUTFITS,
  loadLook,
  parseLook,
  resetLookCache,
  saveLook,
  withOutfit,
} from "./avatar";

beforeEach(() => {
  window.localStorage.clear();
  resetLookCache();
});

it("falls back to the default for junk", () => {
  expect(parseLook(null)).toEqual(DEFAULT_LOOK);
  expect(parseLook("x")).toEqual(DEFAULT_LOOK);
});

it("falls back field by field", () => {
  const look = parseLook({ body: "nu", outfit: "nope", colors: { top: "#ABCDEF", hair: "red" } });
  expect(look.body).toBe("nu");
  expect(look.outfit).toBe(DEFAULT_LOOK.outfit);
  expect(look.colors.top).toBe("#abcdef");
  expect(look.colors.hair).toBe(DEFAULT_LOOK.colors.hair);
  expect(look.colors.skin).toBe(DEFAULT_LOOK.colors.skin);
});

it("saves and loads per user id", () => {
  saveLook("a", { ...DEFAULT_LOOK, body: "nu" });
  expect(loadLook("a").body).toBe("nu");
  expect(loadLook("b")).toEqual(DEFAULT_LOOK);
  resetLookCache();
  expect(loadLook("a").body).toBe("nu");
  expect(window.localStorage.getItem("monarch.lobbyAvatar.a")).toContain('"nu"');
});

it("applies an outfit's colours and keeps hair and skin", () => {
  const look = withOutfit(DEFAULT_LOOK, "hoang-gia");
  const preset = OUTFITS.find((o) => o.id === "hoang-gia")!;
  expect(look.outfit).toBe("hoang-gia");
  expect(look.colors.top).toBe(preset.colors.top);
  expect(look.colors.bottom).toBe(preset.colors.bottom);
  expect(look.colors.hair).toBe(DEFAULT_LOOK.colors.hair);
  expect(look.colors.skin).toBe(DEFAULT_LOOK.colors.skin);
});

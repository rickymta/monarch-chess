import { Color } from "@monarch/api";
import { expect, it } from "vitest";
import { hasTimeLimit, oppositeColor, sideToMove } from "./rules";

it("reads the side to move from the FEN, falling back to ply parity", () => {
  expect(sideToMove("8/8/8/8/8/8/8/8 b - - 0 1", 0)).toBe(Color.BLACK);
  expect(sideToMove("8/8/8/8/8/8/8/8 w - - 0 1", 3)).toBe(Color.WHITE);
  expect(sideToMove("", 3)).toBe(Color.BLACK);
  expect(sideToMove("garbage", 2)).toBe(Color.WHITE);
});

it("treats 0+0 and a missing time control as untimed", () => {
  expect(hasTimeLimit({ initialSeconds: 0, incrementSeconds: 0 })).toBe(false);
  expect(hasTimeLimit(undefined)).toBe(false);
  expect(hasTimeLimit({ initialSeconds: 0, incrementSeconds: 2 })).toBe(true);
  expect(hasTimeLimit({ initialSeconds: 60, incrementSeconds: 0 })).toBe(true);
});

it("flips colours", () => {
  expect(oppositeColor(Color.WHITE)).toBe(Color.BLACK);
  expect(oppositeColor(Color.BLACK)).toBe(Color.WHITE);
});

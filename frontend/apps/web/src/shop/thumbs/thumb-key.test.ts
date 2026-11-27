import { expect, it } from "vitest";
import { THUMB_PX, THUMB_STYLE, thumbKey } from "./thumb-key";

it("builds a key from style, id, version and size", () => {
  expect(thumbKey("classic", 2, 256)).toBe(`v${THUMB_STYLE}:classic:2:256`);
});

it("differs per version and size", () => {
  expect(thumbKey("a", 1, THUMB_PX)).not.toBe(thumbKey("a", 2, THUMB_PX));
  expect(thumbKey("a", 1, 128)).not.toBe(thumbKey("a", 1, 256));
});

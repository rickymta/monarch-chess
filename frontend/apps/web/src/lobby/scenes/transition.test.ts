import { describe, expect, it } from "vitest";
import {
  FADE_SECONDS,
  REDUCED_FADE_SECONDS,
  advance,
  blackAlpha,
  createTransition,
  flyProgress,
  isBusy,
  planExit,
  planWalk,
  reverseTransition,
  startTransition,
  visibleScene,
} from "./transition";

describe("transition", () => {
  it("starts in the hall and ignores exit", () => {
    const t = createTransition();
    expect(t.phase).toBe("hall");
    expect(startTransition(t, "exit")).toBe(t);
    expect(isBusy(t)).toBe(false);
  });

  it("enters: fades out on the hall, swaps to the interior, fades in", () => {
    let t = startTransition(createTransition(), "enter");
    expect(t.phase).toBe("fading-out");
    expect(visibleScene(t)).toBe("hall");
    expect(isBusy(t)).toBe(true);

    let r = advance(t, FADE_SECONDS / 2);
    expect(r.swapped).toBeUndefined();
    expect(blackAlpha(r.state)).toBeCloseTo(0.5);
    expect(flyProgress(r.state)).toBeCloseTo(0.5);

    r = advance(r.state, FADE_SECONDS / 2 + 0.01);
    expect(r.swapped).toBe("interior");
    expect(r.state.phase).toBe("fading-in");
    expect(visibleScene(r.state)).toBe("interior");
    expect(blackAlpha(r.state)).toBeGreaterThan(0.9);

    r = advance(r.state, FADE_SECONDS);
    expect(r.finished).toBe(true);
    expect(r.state.phase).toBe("interior");
    expect(blackAlpha(r.state)).toBe(0);
    t = r.state;
    expect(startTransition(t, "enter")).toBe(t);
  });

  it("exits the same way in reverse and ends in the hall", () => {
    let s = advance(startTransition(createTransition(), "enter"), 10).state;
    expect(s.phase).toBe("interior");
    s = startTransition(s, "exit");
    expect(visibleScene(s)).toBe("interior");
    const r = advance(s, FADE_SECONDS + 0.01);
    expect(r.swapped).toBe("hall");
    expect(visibleScene(r.state)).toBe("hall");
    const end = advance(r.state, FADE_SECONDS);
    expect(end.state.phase).toBe("hall");
    expect(end.finished).toBe(true);
  });

  it("a huge step swaps once and finishes", () => {
    const r = advance(startTransition(createTransition(), "enter"), 5);
    expect(r.swapped).toBe("interior");
    expect(r.finished).toBe(true);
    expect(r.state.phase).toBe("interior");
  });

  it("pulls the camera back while fading in", () => {
    const out = advance(startTransition(createTransition(), "enter"), FADE_SECONDS + 0.001);
    expect(flyProgress(out.state)).toBeCloseTo(1, 1);
    const mid = advance(out.state, FADE_SECONDS / 2);
    expect(flyProgress(mid.state)).toBeCloseTo(0.5, 1);
  });

  it("reduced motion: 150 ms fades and no camera fly", () => {
    const t = startTransition(createTransition(true), "enter");
    const half = advance(t, REDUCED_FADE_SECONDS / 2);
    expect(blackAlpha(half.state)).toBeCloseTo(0.5);
    expect(flyProgress(half.state)).toBe(0);
    const r = advance(t, REDUCED_FADE_SECONDS + 0.001);
    expect(r.swapped).toBe("interior");
    expect(advance(r.state, REDUCED_FADE_SECONDS).state.phase).toBe("interior");
  });
});

describe("reversing and planning", () => {
  const entering = (secs: number) => {
    const t = startTransition(createTransition(), "enter");
    return advance(t, secs).state;
  };
  const inside = () => advance(startTransition(createTransition(), "enter"), 5).state;

  it("reverses an enter before the swap: the fade continues back to the hall", () => {
    const t = entering(0.2);
    const alpha = blackAlpha(t);
    const back = reverseTransition(t);
    expect(back.phase).toBe("fading-in");
    expect(visibleScene(back)).toBe("hall");
    expect(blackAlpha(back)).toBeCloseTo(alpha);
    // It never swaps: finishing lands in the hall.
    const r = advance(back, 1);
    expect(r.swapped).toBeUndefined();
    expect(r.finished).toBe(true);
    expect(r.state.phase).toBe("hall");
  });

  it("only reverses a fading-out enter", () => {
    expect(reverseTransition(createTransition())).toEqual(createTransition());
    const i = inside();
    expect(reverseTransition(i)).toBe(i);
    const fin = advance(entering(FADE_SECONDS + 0.01), 0.1).state;
    expect(reverseTransition(fin)).toBe(fin);
  });

  it("plans an exit request per phase", () => {
    expect(planExit(createTransition())).toBe("none");
    expect(planExit(entering(0.1))).toBe("reverse");
    expect(planExit(entering(FADE_SECONDS + 0.1))).toBe("queue");
    expect(planExit(inside())).toBe("exit");
    expect(planExit(startTransition(inside(), "exit"))).toBe("none");
  });

  it("plans a walk request per phase", () => {
    expect(planWalk(createTransition())).toBe("walk");
    expect(planWalk(inside())).toBe("exit");
    expect(planWalk(entering(0.1))).toBe("reverse");
    expect(planWalk(entering(FADE_SECONDS + 0.1))).toBe("wait");
    expect(planWalk(startTransition(inside(), "exit"))).toBe("wait");
  });
});

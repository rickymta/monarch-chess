import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_LOOK } from "../avatar";
import { BUBBLE_MS, HallExtras, type HallExtrasHandle } from "./hall-extras";
import type { PodiumFigure } from "./podium";

const figures: PodiumFigure[] = [
  { userId: "u1", name: "An", rank: 1, look: DEFAULT_LOOK, score: "1850 Elo" },
  { userId: "u2", name: "Bình", rank: 2, look: DEFAULT_LOOK, score: "Vàng II · 45 điểm" },
];

async function setup(activeId: string | null) {
  const ref = createRef<HallExtrasHandle>();
  const root = createRootRoute({
    component: () => <HallExtras ref={ref} figures={figures} activeId={activeId} />,
  });
  const profile = createRoute({ getParentRoute: () => root, path: "/nguoi-choi/$id" });
  const router = createRouter({
    routeTree: root.addChildren([profile]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText("An");
  return ref;
}

const plate = (name: string) => {
  const a = screen.getByText(name).closest("a");
  if (!a) throw new Error(name);
  return a;
};

afterEach(() => vi.useRealTimers());

it("renders a plate link per podium figure and positions it from frames", async () => {
  const ref = await setup(null);
  const link = plate("An");
  expect(link.getAttribute("href")).toBe("/nguoi-choi/u1");
  expect(link.textContent).toContain("#1");
  expect(link.textContent).toContain("1850 Elo");
  expect(plate("Bình").textContent).toContain("Vàng II · 45 điểm");
  act(() => ref.current?.onFrame({ podium: [{ x: 10, y: 20 }, null], npcs: {} }));
  expect(link.style.transform).toContain("translate(10px, 20px)");
  expect(link.style.visibility).toBe("visible");
  expect(plate("Bình").style.visibility).toBe("hidden");
});

it("shows the NPC greeting for a while when the zone has an NPC", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await setup("ghep-tran");
  const text = await screen.findByText(/Tiếp tân Mai/);
  expect(text.parentElement?.getAttribute("aria-hidden")).toBe("true");
  act(() => {
    vi.advanceTimersByTime(BUBBLE_MS + 50);
  });
  expect(screen.queryByText(/Tiếp tân Mai/)).toBeNull();
});

it("shows no bubble for a zone without an NPC", async () => {
  await setup("bang-xep-hang");
  expect(document.querySelector(".lobby-hall__bubble")).toBeNull();
});

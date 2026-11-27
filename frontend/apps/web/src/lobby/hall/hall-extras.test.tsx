import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { DEFAULT_LOOK } from "../avatar";
import { HallExtras, type HallExtrasHandle } from "./hall-extras";
import type { PodiumFigure } from "./podium";

const figures: PodiumFigure[] = [
  { userId: "u1", name: "An", rank: 1, look: DEFAULT_LOOK, score: "1850 Elo" },
  { userId: "u2", name: "Bình", rank: 2, look: DEFAULT_LOOK, score: "Vàng II · 45 điểm" },
];

async function setup() {
  const ref = createRef<HallExtrasHandle>();
  const root = createRootRoute({
    component: () => <HallExtras ref={ref} figures={figures} />,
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

it("renders a plate link per podium figure and positions it from frames", async () => {
  const ref = await setup();
  const link = plate("An");
  expect(link.getAttribute("href")).toBe("/nguoi-choi/u1");
  expect(link.textContent).toContain("#1");
  expect(link.textContent).toContain("1850 Elo");
  expect(plate("Bình").textContent).toContain("Vàng II · 45 điểm");
  act(() => ref.current?.onFrame({ podium: [{ x: 10, y: 20 }, null] }));
  expect(link.style.transform).toContain("translate(10px, 20px)");
  expect(link.style.visibility).toBe("visible");
  expect(plate("Bình").style.visibility).toBe("hidden");
});

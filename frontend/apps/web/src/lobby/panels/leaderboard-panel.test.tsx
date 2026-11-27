import { createRouterTransport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { AccountService, LeaderboardService } from "@monarch/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { getPodiumBoard, resetPodiumBoard } from "../hall/podium-board";
import { LeaderboardPanel } from "./leaderboard-panel";

beforeEach(() => resetPodiumBoard());

it("writes the selected tabs to the podium board store", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({}) } as never);
    service(LeaderboardService, { getLeaderboard: () => ({ entries: [] }) } as never);
  });
  const router = createRouter({
    routeTree: createRootRoute({ component: LeaderboardPanel }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <TransportProvider transport={transport}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </TransportProvider>,
  );
  expect(getPodiumBoard()).toEqual({ kind: "elo", control: "blitz" });
  fireEvent.click(await screen.findByRole("tab", { name: "Rapid" }));
  fireEvent.click(screen.getByRole("tab", { name: "Rank mùa" }));
  await waitFor(() => expect(getPodiumBoard()).toEqual({ kind: "mua", control: "rapid" }));
});

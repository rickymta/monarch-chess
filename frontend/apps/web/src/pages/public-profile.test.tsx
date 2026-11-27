import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  PublicProfileSchema,
  RatingCategory,
  RatingSchema,
  RealtimeService,
  UserSummarySchema,
} from "@monarch/api";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render";

class FakeWebSocket {
  onmessage = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
}

beforeEach(() => vi.stubGlobal("WebSocket", FakeWebSocket));
afterEach(() => vi.unstubAllGlobals());

function setup(gamesPlayed: number) {
  const profile = create(PublicProfileSchema, {
    user: create(UserSummarySchema, { id: "u2", displayName: "Chi" }),
    gamesPlayed,
    ratings: [create(RatingSchema, { category: RatingCategory.BLITZ, rating: 1337, games: 12 })],
  });
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => ({}),
      getPublicProfile: () => ({ profile }),
    } as never);
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  return renderApp("/nguoi-choi/u2", transport);
}

it("public profile shows ratings and games played", async () => {
  setup(42);
  expect(await screen.findByText("Số ván: 42")).toBeInTheDocument();
  expect(screen.getByText("1337")).toBeInTheDocument();
});

it("public profile shows zero games played", async () => {
  setup(0);
  expect(await screen.findByText("Số ván: 0")).toBeInTheDocument();
});

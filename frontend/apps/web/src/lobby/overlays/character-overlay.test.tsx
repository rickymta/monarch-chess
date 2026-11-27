import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CharacterOverlay } from "./character-overlay";
import { BUBBLE_TTL_MS, lobbyBubbles, resetLobbyBubbles } from "./bubbles";

beforeEach(() => {
  vi.useFakeTimers();
  resetLobbyBubbles();
});
afterEach(() => vi.useRealTimers());

it("shows the nameplate, then a bubble after a push, hidden again after expiry", () => {
  render(<CharacterOverlay userId="u1" name="An" nameplateId="nameplate-royal" />);
  expect(screen.getByText("An")).toHaveClass("nameplate--royal");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  act(() => lobbyBubbles.push("u1", "xin chào"));
  expect(screen.getByRole("status")).toHaveTextContent("xin chào");
  act(() => {
    vi.advanceTimersByTime(BUBBLE_TTL_MS - 1);
  });
  expect(screen.getByRole("status")).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("ignores bubbles of other users", () => {
  render(<CharacterOverlay userId="u1" name="An" />);
  act(() => lobbyBubbles.push("u2", "hi"));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

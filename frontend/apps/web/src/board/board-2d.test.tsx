import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Square } from "chess.js";
import { Board2D } from "./board-2d";
import type { BoardViewProps } from "./types";
import type { PieceCode } from "@/catalog/types";

const START: [Square, PieceCode][] = [
  ["e1", "wk"],
  ["e8", "bk"],
  ["e4", "wn"],
];

function props(over: Partial<BoardViewProps> = {}): BoardViewProps {
  return {
    pieces: new Map(START),
    orientation: "white",
    legalTargets: [],
    interactive: true,
    onSquareClick: vi.fn(),
    theme: { light: "#eee", dark: "#555", frame: "#222", trim: "#aa8" },
    whiteSet2d: "a",
    blackSet2d: "b",
    whiteSet3d: "a",
    blackSet3d: "b",
    ...over,
  };
}

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Board2D", () => {
  it("renders 64 buttons with Vietnamese labels", async () => {
    wrap(<Board2D {...props()} />);
    const grid = screen.getByRole("grid", { name: "Bàn cờ" });
    expect(within(grid).getAllByRole("button")).toHaveLength(64);
    expect(screen.getByRole("button", { name: "e1, Vua trắng" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "e4, Mã trắng" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "a1, trống" })).toBeInTheDocument();
    await screen.findByRole("grid");
  });

  it("starts at h1 when orientation is black", () => {
    wrap(<Board2D {...props({ orientation: "black" })} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveAccessibleName("h1, trống");
  });

  it("clicks, keyboard-navigates and marks selection", () => {
    const onSquareClick = vi.fn();
    wrap(<Board2D {...props({ onSquareClick, selected: "e4" })} />);
    const e4 = screen.getByRole("button", { name: "e4, Mã trắng" });
    expect(e4).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(e4);
    expect(onSquareClick).toHaveBeenCalledWith("e4");
    e4.focus();
    fireEvent.keyDown(e4, { key: "ArrowRight" });
    expect(screen.getByRole("button", { name: "f4, trống" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(screen.getByRole("button", { name: "f5, trống" })).toHaveFocus();
  });
});

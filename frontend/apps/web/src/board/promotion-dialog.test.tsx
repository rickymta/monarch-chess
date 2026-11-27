import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromotionDialog } from "./promotion-dialog";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 200 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const onChoose = vi.fn();
  const onCancel = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PromotionDialog color="white" set2d="a" onChoose={onChoose} onCancel={onCancel} />
    </QueryClientProvider>,
  );
  return { onChoose, onCancel };
}

describe("PromotionDialog", () => {
  it("offers four pieces and reports the choice", () => {
    const { onChoose } = setup();
    for (const n of ["Hậu trắng", "Xe trắng", "Tượng trắng", "Mã trắng"])
      expect(screen.getByRole("button", { name: n })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Xe trắng" }));
    expect(onChoose).toHaveBeenCalledWith("r");
  });

  it("cancels on Escape", () => {
    const { onCancel } = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });
});

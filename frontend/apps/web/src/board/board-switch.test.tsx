import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BoardSwitch } from "./board-switch";

describe("BoardSwitch", () => {
  it("renders nothing without WebGL", () => {
    const { container } = render(<BoardSwitch mode="2d" setMode={vi.fn()} webgl={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("marks the current mode and switches on click", () => {
    const setMode = vi.fn();
    render(<BoardSwitch mode="2d" setMode={setMode} webgl />);
    expect(screen.getByRole("group", { name: "Kiểu bàn cờ" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2D" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "3D" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "3D" }));
    expect(setMode).toHaveBeenCalledWith("3d");
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ZONE_PANELS } from "./zone-panels";
import { ZonePanelFrame } from "./zone-panel-frame";
import { LOBBY_ZONES } from "./zones";

const zone = LOBBY_ZONES[0];
const original: ComponentType = ZONE_PANELS[zone.id];
afterEach(() => {
  ZONE_PANELS[zone.id] = original;
});

it("isolates a broken panel and lets the user retry", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let broken = true;
  ZONE_PANELS[zone.id] = () => {
    if (broken) throw new Error("boom");
    return <p>panel ok</p>;
  };
  render(<ZonePanelFrame zone={zone} onClose={() => {}} />);
  expect(screen.getByText("Không tải được bảng này.")).toBeInTheDocument();
  // The frame itself (heading, close button) survives.
  expect(screen.getByRole("button", { name: "Đóng bảng" })).toBeInTheDocument();
  broken = false;
  fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  expect(screen.getByText("panel ok")).toBeInTheDocument();
});

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LOBBY_ZONES, type LobbyZone } from "../zones";
import { ZoneInterior } from "./zone-interior";

vi.mock("../zone-panels", () => ({
  ZONE_PANELS: new Proxy({}, { get: () => () => <p>nội dung bảng</p> }),
}));

const zone = LOBBY_ZONES.find((z) => z.id === "ghep-tran") as LobbyZone;
const layout = { board: { x: 100, y: 40, w: 600, h: 340 }, npc: { x: 400, y: 420 } };

function setup() {
  const onExit = vi.fn();
  render(<ZoneInterior zone={zone} layout={layout} onExit={onExit} />);
  return onExit;
}

it("greets in a non-modal dialog named after the NPC", () => {
  setup();
  const dialog = screen.getByRole("dialog", { name: zone.npc?.name });
  expect(dialog.getAttribute("aria-modal")).toBe("false");
  expect(dialog).toHaveTextContent(zone.npc?.greeting ?? "");
});

it("answers a quick question with its reply", () => {
  setup();
  const line = zone.npc?.lines?.[1];
  if (!line) throw new Error("line");
  fireEvent.click(screen.getByRole("button", { name: line.ask }));
  expect(screen.getByRole("dialog")).toHaveTextContent(line.reply);
});

it("fits the zone panel over the board rectangle", () => {
  setup();
  const panel = screen.getByRole("region", { name: /Bảng khu/ });
  expect(panel).toHaveTextContent("nội dung bảng");
  // Inset 2.5% inside the board's frame.
  expect(panel.style.left).toBe("115px");
  expect(panel.style.top).toBe(`${40 + 340 * 0.025}px`);
  expect(panel.style.width).toBe("570px");
});

it("leaves through the back button and Escape", () => {
  const onExit = setup();
  // The big "Quay lại" button over the scene and the dialog's own "Quay lại sảnh".
  const [overScene, inDialog] = screen.getAllByRole("button", { name: "Quay lại sảnh" });
  expect(overScene).toHaveClass("zone-back");
  expect(overScene).toHaveTextContent("Quay lại");
  expect(inDialog).toHaveTextContent("Quay lại sảnh");
  fireEvent.click(overScene!);
  fireEvent.click(inDialog!);
  expect(onExit).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(onExit).toHaveBeenCalledTimes(3);
});

it("keeps the board panel above the dock", () => {
  setup();
  const panel = screen.getByRole("region", { name: /Bảng khu/ });
  expect(panel.style.maxHeight).toBe(`calc(100% - ${40 + 340 * 0.025}px)`);
});

it("Mở bảng moves focus into the panel", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Mở bảng" }));
  expect(screen.getByRole("heading", { level: 2, name: zone.title })).toHaveFocus();
});

it("closing the panel on the board brings it back with Mở bảng", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Đóng bảng" }));
  expect(screen.queryByRole("region", { name: /Bảng khu/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Mở bảng" }));
  expect(screen.getByRole("region", { name: /Bảng khu/ })).toBeInTheDocument();
});

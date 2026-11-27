import { create } from "@bufbuild/protobuf";
import { CatalogItemSchema, CatalogKind, GameLoadoutSchema } from "@monarch/api";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BoardMode } from "@/board/use-board-mode";
import { RoomDisplayPicker, roomDisplayKey, useRoomDisplay } from "./room-display-picker";

const items = [
  ["ink-priv", "Mẫu của đối thủ", CatalogKind.PIECES_2D, false, true],
  ["ink-owned", "Mẫu 2D đã có", CatalogKind.PIECES_2D, true, true],
  ["sculpted", "Mẫu 3D đã có", CatalogKind.PIECES_3D, true, true],
  ["retired", "Mẫu ẩn", CatalogKind.PIECES_2D, true, false],
  ["jade", "Bàn ngọc", CatalogKind.BOARD, true, true],
  ["classic-board", "Bàn cổ điển", CatalogKind.BOARD, true, true],
  ["gold-priv", "Bàn vàng chưa có", CatalogKind.BOARD, false, true],
] as const;
let catalogReady = true;
vi.mock("@connectrpc/connect-query", () => ({
  useQuery: () =>
    catalogReady
      ? {
          isPending: false,
          data: {
            items: items.map(([id, name, kind, owned, enabled]) =>
              create(CatalogItemSchema, { id, name, kind, owned, enabled }),
            ),
          },
        }
      : { data: undefined, isPending: true },
}));

const loadout = create(GameLoadoutSchema, {
  board: "gold-priv",
  whitePieces2d: "ink-classic",
  blackPieces2d: "ink-priv",
  whitePieces3d: "classic",
  blackPieces3d: "guard",
});

function Harness({ viewer = "v1", mode = "2d" }: { viewer?: string; mode?: BoardMode }) {
  const display = useRoomDisplay(viewer, loadout);
  return (
    <>
      <RoomDisplayPicker display={display} mode={mode} />
      <output>
        {[
          display.current("2d", "white"),
          display.current("2d", "black"),
          display.current("3d", "white"),
          display.current("3d", "black"),
          display.currentBoard(),
        ].join("/")}
      </output>
    </>
  );
}

beforeEach(() => {
  localStorage.clear();
  catalogReady = true;
});

it("keeps independent per-side and per-mode choices and can restore the opponent's match set", () => {
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Mẫu bàn & quân" }));
  expect(screen.getByRole("option", { name: "Theo ván · Mẫu của đối thủ" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Mẫu của đối thủ" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Mẫu ẩn" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "ink-owned" } });
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-owned/classic/guard/gold-priv",
  );
  view.rerender(<Harness mode="3d" />);
  fireEvent.change(screen.getByLabelText("Quân trắng"), { target: { value: "sculpted" } });
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-owned/sculpted/guard/gold-priv",
  );
  view.rerender(<Harness />);
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "" } });
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-priv/sculpted/guard/gold-priv",
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("button", { name: "Mẫu bàn & quân" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

it("isolates persistent choices by account and ignores invalid stored assets", () => {
  localStorage.setItem(
    roomDisplayKey("v1"),
    JSON.stringify({
      whitePieces2d: "ink-owned",
      blackPieces2d: "retired",
      whitePieces3d: "ink-owned",
      blackPieces3d: "sculpted",
    }),
  );
  const view = render(<Harness key="first" />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-owned/ink-priv/classic/sculpted/gold-priv",
  );
  view.rerender(<Harness key="otherViewer" viewer="v2" />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-priv/classic/guard/gold-priv",
  );
  localStorage.setItem(roomDisplayKey("v1"), "{malformed");
  view.rerender(<Harness key="malformed" />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-priv/classic/guard/gold-priv",
  );
});

it("lets the viewer pick an owned board, shows the match board, and can go back to it", () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Mẫu bàn & quân" }));
  expect(screen.getByRole("region", { name: "Mẫu bàn và quân trong phòng" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Theo ván · Bàn vàng chưa có" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Bàn vàng chưa có" })).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Bàn ngọc" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-priv/classic/guard/jade");
  expect(localStorage.getItem(roomDisplayKey("v1"))).toContain('"board":"jade"');
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "" } });
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  expect(localStorage.getItem(roomDisplayKey("v1"))).toBeNull();
});

it("applies the board choice in both modes and ignores a stored board that is not owned", () => {
  localStorage.setItem(roomDisplayKey("v1"), JSON.stringify({ board: "classic-board" }));
  const view = render(<Harness mode="3d" />);
  expect(screen.getByRole("status")).toHaveTextContent("/classic-board");
  view.rerender(<Harness mode="2d" />);
  expect(screen.getByRole("status")).toHaveTextContent("/classic-board");
  localStorage.setItem(roomDisplayKey("v1"), JSON.stringify({ board: "gold-priv" }));
  view.rerender(<Harness key="invalid" />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  localStorage.setItem(roomDisplayKey("v1"), JSON.stringify({ board: 7, extra: "x" }));
  view.rerender(<Harness key="nonString" />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
});

it("hides the picker without a signed-in viewer", () => {
  render(<Harness viewer="" />);
  expect(screen.queryByRole("button", { name: "Mẫu bàn & quân" })).not.toBeInTheDocument();
});

it("uses stored choices as they are while the catalog is pending, then validates them", () => {
  localStorage.setItem(
    roomDisplayKey("v1"),
    JSON.stringify({ board: "jade", whitePieces2d: "retired", blackPieces3d: "sculpted" }),
  );
  catalogReady = false;
  const view = render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent("retired/ink-priv/classic/sculpted/jade");
  catalogReady = true;
  view.rerender(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-priv/classic/sculpted/jade",
  );
});

it("re-reads the stored choices when the viewer changes without a remount", () => {
  localStorage.setItem(roomDisplayKey("v2"), JSON.stringify({ board: "jade" }));
  const view = render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  view.rerender(<Harness viewer="v2" />);
  expect(screen.getByRole("status")).toHaveTextContent("/jade");
});

it("carries a choice into a later game for the same viewer but not to another viewer", () => {
  const first = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Mẫu bàn & quân" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "ink-owned" } });
  first.unmount();
  // A later game: a new hook mount with a different match loadout, same viewer.
  function LaterGame({ viewer }: { viewer: string }) {
    const d = useRoomDisplay(
      viewer,
      create(GameLoadoutSchema, { board: "other", blackPieces2d: "x" }),
    );
    return <output>{`${d.currentBoard()}/${d.current("2d", "black")}`}</output>;
  }
  const later = render(<LaterGame viewer="v1" />);
  expect(screen.getByRole("status")).toHaveTextContent("jade/ink-owned");
  later.unmount();
  render(<LaterGame viewer="v2" />);
  expect(screen.getByRole("status")).toHaveTextContent("other/x");
  expect(roomDisplayKey("v1")).not.toMatch(/g1|r1|:/);
});

it("falls back to the match for a stored asset that is no longer owned, keeping owned ones", () => {
  localStorage.setItem(
    roomDisplayKey("v1"),
    JSON.stringify({ board: "gold-priv", whitePieces2d: "ink-priv", blackPieces2d: "ink-owned" }),
  );
  render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-owned/classic/guard/gold-priv",
  );
  fireEvent.click(screen.getByRole("button", { name: "Mẫu bàn & quân" }));
  expect(screen.getByLabelText("Bàn cờ")).toHaveValue("");
  expect(screen.getByLabelText("Quân đen")).toHaveValue("ink-owned");
});

it("clears only the field set back to the match", () => {
  localStorage.setItem(
    roomDisplayKey("v1"),
    JSON.stringify({ board: "jade", blackPieces2d: "ink-owned" }),
  );
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Mẫu bàn & quân" }));
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "" } });
  expect(JSON.parse(localStorage.getItem(roomDisplayKey("v1")) ?? "{}")).toEqual({ board: "jade" });
});

it("drops stored entries that are no longer valid when a new choice is written", () => {
  localStorage.setItem(roomDisplayKey("v1"), JSON.stringify({ whitePieces2d: "retired" }));
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Mẫu bàn & quân" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  expect(JSON.parse(localStorage.getItem(roomDisplayKey("v1")) ?? "{}")).toEqual({
    board: "jade",
  });
});

it("announces a popup and only references it while open", () => {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Mẫu bàn & quân" });
  expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  expect(trigger).not.toHaveAttribute("aria-controls");
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-controls");
});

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
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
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

function Harness({
  viewer = "v1",
  mode = "2d",
  game = "g1",
}: {
  viewer?: string;
  mode?: BoardMode;
  game?: string;
}) {
  const display = useRoomDisplay(viewer, game, loadout);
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

function seed(viewer: string, game: string, overrides: object) {
  localStorage.setItem(
    roomDisplayKey(viewer),
    JSON.stringify({ games: { [game]: overrides }, order: [game] }),
  );
}
function saved(viewer = "v1") {
  return JSON.parse(localStorage.getItem(roomDisplayKey(viewer)) ?? "{}") as {
    games?: Record<string, object>;
    order?: string[];
  };
}

beforeEach(() => {
  localStorage.clear();
  catalogReady = true;
});

it("keeps independent per-side and per-mode choices and can restore the opponent's match set", () => {
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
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
  expect(screen.getByRole("button", { name: "Hiển thị phía tôi" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

it("isolates persistent choices by account and ignores invalid stored assets", () => {
  seed("v1", "g1", {
    whitePieces2d: "ink-owned",
    blackPieces2d: "retired",
    whitePieces3d: "ink-owned",
    blackPieces3d: "sculpted",
  });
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
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  expect(screen.getByRole("region", { name: "Hiển thị phía tôi trong ván" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Theo ván · Bàn vàng chưa có" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Bàn vàng chưa có" })).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Bàn ngọc" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-priv/classic/guard/jade");
  expect(saved().games).toEqual({ g1: { board: "jade" } });
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "" } });
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  expect(localStorage.getItem(roomDisplayKey("v1"))).toBeNull();
});

it("applies the board choice in both modes and ignores a stored board that is not owned", () => {
  seed("v1", "g1", { board: "classic-board" });
  const view = render(<Harness mode="3d" />);
  expect(screen.getByRole("status")).toHaveTextContent("/classic-board");
  view.rerender(<Harness mode="2d" />);
  expect(screen.getByRole("status")).toHaveTextContent("/classic-board");
  seed("v1", "g1", { board: "gold-priv" });
  view.rerender(<Harness key="invalid" />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  seed("v1", "g1", { board: 7, extra: "x" });
  view.rerender(<Harness key="nonString" />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
});

it("hides the picker without a signed-in viewer", () => {
  render(<Harness viewer="" />);
  expect(screen.queryByRole("button", { name: "Hiển thị phía tôi" })).not.toBeInTheDocument();
});

it("uses stored choices as they are while the catalog is pending, then validates them", () => {
  seed("v1", "g1", { board: "jade", whitePieces2d: "retired", blackPieces3d: "sculpted" });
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
  seed("v2", "g1", { board: "jade" });
  const view = render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  view.rerender(<Harness viewer="v2" />);
  expect(screen.getByRole("status")).toHaveTextContent("/jade");
});

it("applies a choice to one game only, not to another game or viewer", () => {
  const first = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "ink-owned" } });
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-owned/classic/guard/jade");
  first.unmount();
  const sameGame = render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-owned/classic/guard/jade");
  sameGame.unmount();
  const otherGame = render(<Harness game="g2" />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-priv/classic/guard/gold-priv",
  );
  otherGame.unmount();
  render(<Harness viewer="v2" />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-priv/classic/guard/gold-priv",
  );
  expect(roomDisplayKey("a/b")).toBe("monarch.roomDisplay.v2.a%2Fb");
});

it("re-reads when the game changes without a remount", () => {
  seed("v1", "g2", { board: "jade" });
  const view = render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
  view.rerender(<Harness game="g2" />);
  expect(screen.getByRole("status")).toHaveTextContent("/jade");
});

it("keeps the overrides of different games side by side", () => {
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  view.rerender(<Harness game="g2" />);
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "classic-board" } });
  expect(saved().games).toEqual({ g1: { board: "jade" }, g2: { board: "classic-board" } });
  view.rerender(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent("/jade");
});

it("keeps only the 20 most recently written games", () => {
  const games = Object.fromEntries(
    Array.from({ length: 20 }, (_, i) => [`old${i}`, { board: "jade" }]),
  );
  localStorage.setItem(roomDisplayKey("v1"), JSON.stringify({ games, order: Object.keys(games) }));
  render(<Harness game="new" />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "classic-board" } });
  const { order = [], games: kept = {} } = saved();
  expect(order).toHaveLength(20);
  expect(order[0]).toBe("old1");
  expect(order.at(-1)).toBe("new");
  expect(kept).not.toHaveProperty("old0");
  expect(kept).toHaveProperty("new");
});

it("removes only the emptied game's entry", () => {
  localStorage.setItem(
    roomDisplayKey("v1"),
    JSON.stringify({
      games: { g1: { board: "jade" }, g2: { board: "classic-board" } },
      order: ["g1", "g2"],
    }),
  );
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "" } });
  expect(saved()).toEqual({ games: { g2: { board: "classic-board" } }, order: ["g2"] });
});

it("removes the legacy global key and ignores its content", () => {
  localStorage.setItem("monarch.roomDisplay.v1", JSON.stringify({ board: "jade" }));
  render(<Harness />);
  expect(localStorage.getItem("monarch.roomDisplay.v1")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("/gold-priv");
});

it("links to the default collection page", () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  expect(screen.getByText(/Chỉ đổi trên máy bạn, trong ván này/)).toBeInTheDocument();
  expect(screen.getByText("(áp dụng từ ván sau)")).toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Hiển thị phía tôi trong ván" }),
  ).toHaveAccessibleDescription(/người cầm quân đó/);
  expect(screen.getByRole("link", { name: "Đổi mẫu mặc định" })).toHaveAttribute(
    "href",
    "/bo-suu-tap",
  );
});

it("falls back to the match for a stored asset that is no longer owned, keeping owned ones", () => {
  seed("v1", "g1", { board: "gold-priv", whitePieces2d: "ink-priv", blackPieces2d: "ink-owned" });
  render(<Harness />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "ink-classic/ink-owned/classic/guard/gold-priv",
  );
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  expect(screen.getByLabelText("Bàn cờ")).toHaveValue("");
  expect(screen.getByLabelText("Quân đen")).toHaveValue("ink-owned");
});

it("clears only the field set back to the match", () => {
  seed("v1", "g1", { board: "jade", blackPieces2d: "ink-owned" });
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "" } });
  expect(saved().games).toEqual({ g1: { board: "jade" } });
});

it("drops stored entries that are no longer valid when a new choice is written", () => {
  seed("v1", "g1", { whitePieces2d: "retired" });
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Hiển thị phía tôi" }));
  fireEvent.change(screen.getByLabelText("Bàn cờ"), { target: { value: "jade" } });
  expect(saved().games).toEqual({ g1: { board: "jade" } });
});

it("announces a popup and only references it while open", () => {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Hiển thị phía tôi" });
  expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  expect(trigger).not.toHaveAttribute("aria-controls");
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-controls");
});

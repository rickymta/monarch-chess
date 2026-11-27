import { create } from "@bufbuild/protobuf";
import { CatalogItemSchema, CatalogKind, GameLoadoutSchema } from "@monarch/api";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BoardMode } from "@/board/use-board-mode";
import { RoomPiecePicker, roomPieceKey, useRoomPieces } from "./room-piece-picker";

const items = [
  ["ink-priv", "Mẫu của đối thủ", CatalogKind.PIECES_2D, false, true],
  ["ink-owned", "Mẫu 2D đã có", CatalogKind.PIECES_2D, true, true],
  ["sculpted", "Mẫu 3D đã có", CatalogKind.PIECES_3D, true, true],
  ["retired", "Mẫu ẩn", CatalogKind.PIECES_2D, true, false],
] as const;
vi.mock("@connectrpc/connect-query", () => ({
  useQuery: () => ({
    data: {
      items: items.map(([id, name, kind, owned, enabled]) =>
        create(CatalogItemSchema, { id, name, kind, owned, enabled }),
      ),
    },
  }),
}));

const loadout = create(GameLoadoutSchema, {
  whitePieces2d: "ink-classic",
  blackPieces2d: "ink-priv",
  whitePieces3d: "classic",
  blackPieces3d: "guard",
});

function Harness({
  room = "r1",
  viewer = "v1",
  mode = "2d",
}: {
  room?: string;
  viewer?: string;
  mode?: BoardMode;
}) {
  const pieces = useRoomPieces(room, viewer, loadout);
  return (
    <>
      <RoomPiecePicker pieces={pieces} mode={mode} />
      <output>
        {[
          pieces.current("2d", "white"),
          pieces.current("2d", "black"),
          pieces.current("3d", "white"),
          pieces.current("3d", "black"),
        ].join("/")}
      </output>
    </>
  );
}

beforeEach(() => localStorage.clear());

it("keeps independent per-side and per-mode choices and can restore the opponent's match set", () => {
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Mẫu quân" }));
  expect(screen.getByRole("option", { name: "Theo ván · Mẫu của đối thủ" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Mẫu của đối thủ" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Mẫu ẩn" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "ink-owned" } });
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-owned/classic/guard");
  view.rerender(<Harness mode="3d" />);
  fireEvent.change(screen.getByLabelText("Quân trắng"), { target: { value: "sculpted" } });
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-owned/sculpted/guard");
  view.rerender(<Harness />);
  fireEvent.change(screen.getByLabelText("Quân đen"), { target: { value: "" } });
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-priv/sculpted/guard");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("button", { name: "Mẫu quân" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

it("isolates persistent choices by account and room and ignores invalid stored assets", () => {
  localStorage.setItem(
    roomPieceKey("r1", "v1"),
    JSON.stringify({
      whitePieces2d: "ink-owned",
      blackPieces2d: "retired",
      whitePieces3d: "ink-owned",
      blackPieces3d: "sculpted",
    }),
  );
  const view = render(<Harness key="first" />);
  expect(screen.getByRole("status")).toHaveTextContent("ink-owned/ink-priv/classic/sculpted");
  view.rerender(<Harness key="otherViewer" viewer="v2" />);
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-priv/classic/guard");
  view.rerender(<Harness key="otherRoom" room="r2" />);
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-priv/classic/guard");
  localStorage.setItem(roomPieceKey("r1", "v1"), "{malformed");
  view.rerender(<Harness key="malformed" />);
  expect(screen.getByRole("status")).toHaveTextContent("ink-classic/ink-priv/classic/guard");
});

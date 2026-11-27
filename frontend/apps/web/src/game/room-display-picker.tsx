import { useQuery } from "@connectrpc/connect-query";
import { CatalogKind, ShopService, type CatalogItem, type GameLoadout } from "@monarch/api";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { BoardMode } from "@/board/use-board-mode";
import { itemsOfKind } from "@/catalog/use-catalog";
import { Button } from "@/components/ui/button";

type Side = "white" | "black";
const fields = {
  "2d": { white: "whitePieces2d", black: "blackPieces2d" },
  "3d": { white: "whitePieces3d", black: "blackPieces3d" },
} as const;
type PieceField = (typeof fields)[BoardMode][Side];
type Field = PieceField | "board";
type Overrides = Partial<Record<Field, string>>;
const kinds = { "2d": CatalogKind.PIECES_2D, "3d": CatalogKind.PIECES_3D };
const noItems: CatalogItem[] = [];

/** Choices follow the player into later games, so the key has no game id. */
export function roomDisplayKey(viewerId: string) {
  return `monarch.roomDisplay.${encodeURIComponent(viewerId)}`;
}

function readOverrides(key: string): Overrides {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    const clean: Overrides = {};
    const all: Field[] = ["board", ...Object.values(fields).flatMap((mode) => Object.values(mode))];
    for (const field of all) {
      const id: unknown = Object.getOwnPropertyDescriptor(saved, field)?.value;
      if (typeof id === "string" && id) clean[field] = id;
    }
    return clean;
  } catch {
    return {};
  }
}

const fieldKind: Record<Field, CatalogKind> = {
  board: CatalogKind.BOARD,
  whitePieces2d: CatalogKind.PIECES_2D,
  blackPieces2d: CatalogKind.PIECES_2D,
  whitePieces3d: CatalogKind.PIECES_3D,
  blackPieces3d: CatalogKind.PIECES_3D,
};

/**
 * Local, per-viewer display choices that apply in every game. Re-reads storage when the viewer
 * changes. Until the catalog has loaded (or when it fails) stored ids are used as they are: they
 * were validated when saved and the asset resolver falls back to defaults for unknown ids, so
 * the saved look shows from the first render instead of swapping in later.
 */
export function useRoomDisplay(viewerId: string, loadout?: GameLoadout) {
  const key = roomDisplayKey(viewerId);
  const [state, setState] = useState(() => ({ key, overrides: readOverrides(key) }));
  let overrides = state.overrides;
  if (state.key !== key) {
    overrides = readOverrides(key);
    setState({ key, overrides });
  }
  const query = useQuery(ShopService.method.listCatalog, {}, { enabled: !!viewerId });
  const loaded = !!query.data;
  const catalog = query.data?.items ?? noItems;
  const choices = useMemo(() => {
    const owned = catalog.filter((item) => item.owned);
    return {
      "2d": itemsOfKind(owned, kinds["2d"]),
      "3d": itemsOfKind(owned, kinds["3d"]),
      board: itemsOfKind(owned, CatalogKind.BOARD),
    };
  }, [catalog]);
  const choicesOf = (field: Field) =>
    field === "board"
      ? choices.board
      : fieldKind[field] === kinds["2d"]
        ? choices["2d"]
        : choices["3d"];
  const valid = (field: Field, id: string) =>
    !loaded || choicesOf(field).some((item) => item.id === id);

  function stored(field: Field) {
    const id = overrides[field];
    return id && valid(field, id) ? id : "";
  }
  function override(mode: BoardMode, side: Side) {
    return stored(fields[mode][side]);
  }
  function current(mode: BoardMode, side: Side) {
    return override(mode, side) || loadout?.[fields[mode][side]] || "";
  }
  function matchName(mode: BoardMode, side: Side) {
    const id = loadout?.[fields[mode][side]];
    return catalog.find((item) => item.id === id && item.kind === kinds[mode])?.name;
  }
  function boardOverride() {
    return stored("board");
  }
  function currentBoard() {
    return boardOverride() || loadout?.board || "";
  }
  function boardMatchName() {
    const id = loadout?.board;
    return catalog.find((item) => item.id === id && item.kind === CatalogKind.BOARD)?.name;
  }
  function choose(mode: BoardMode, side: Side, id: string) {
    store(fields[mode][side], id);
  }
  function chooseBoard(id: string) {
    store("board", id);
  }
  function store(field: Field, id: string) {
    if (id && !valid(field, id)) return;
    setState((prev) => {
      const next: Overrides = {};
      // Entries that are no longer owned or enabled are dropped whenever we write.
      for (const [name, value] of Object.entries(prev.overrides) as [Field, string][]) {
        if (name !== field && valid(name, value)) next[name] = value;
      }
      if (id) next[field] = id;
      try {
        if (Object.keys(next).length) localStorage.setItem(prev.key, JSON.stringify(next));
        else localStorage.removeItem(prev.key);
      } catch {
        // With storage disabled, the current room still uses the chosen appearance.
      }
      return { key: prev.key, overrides: next };
    });
  }
  return {
    override,
    current,
    matchName,
    choose,
    boardOverride,
    currentBoard,
    boardMatchName,
    chooseBoard,
    available: !!viewerId,
    choices,
    loading: query.isLoading,
    error: query.isError,
  };
}

type PickerProps = { mode: BoardMode; display: ReturnType<typeof useRoomDisplay> };

export function RoomDisplayPicker({ mode, display }: PickerProps) {
  const id = useId();
  const boardId = useId();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target))
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
        event.stopPropagation();
        event.preventDefault();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  if (!display.available) return null;
  return (
    <div ref={container}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        className="h-8 rounded-md border border-border px-2 text-xs font-semibold hover:bg-white/5"
        onClick={() => setOpen(!open)}
      >
        Mẫu bàn & quân
      </button>
      {open && (
        <section
          id={id}
          aria-label="Mẫu bàn và quân trong phòng"
          className="room-display-panel absolute right-0 bottom-full z-30 mb-1 max-h-[min(60dvh,18rem)] w-64 max-w-full space-y-2 overflow-auto rounded-md border border-border bg-card p-3 text-sm shadow-lg"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">Mẫu bàn & quân {mode.toUpperCase()}</h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Đóng chọn mẫu bàn và quân"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              ×
            </Button>
          </div>
          <label htmlFor={boardId} className="block space-y-1">
            <span>Bàn cờ</span>
            <select
              id={boardId}
              className="block w-full rounded border border-border bg-background p-1.5"
              value={display.boardOverride()}
              onChange={(event) => display.chooseBoard(event.target.value)}
            >
              <option value="">
                Theo ván{display.boardMatchName() ? ` · ${display.boardMatchName()}` : ""}
              </option>
              {display.choices.board.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {(["white", "black"] as const).map((side) => {
            const name = display.matchName(mode, side);
            return (
              <label key={side} className="block space-y-1">
                <span>{side === "white" ? "Quân trắng" : "Quân đen"}</span>
                <select
                  className="block w-full rounded border border-border bg-background p-1.5"
                  value={display.override(mode, side)}
                  onChange={(event) => display.choose(mode, side, event.target.value)}
                >
                  <option value="">Theo ván{name ? ` · ${name}` : ""}</option>
                  {display.choices[mode].map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {display.loading && (
            <p role="status" className="text-xs">
              Đang tải bộ sưu tập…
            </p>
          )}
          {display.error && (
            <p role="status" className="text-xs">
              Chưa tải được bộ sưu tập.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

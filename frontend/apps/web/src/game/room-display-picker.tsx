import { useQuery } from "@connectrpc/connect-query";
import { CatalogKind, ShopService, type CatalogItem, type GameLoadout } from "@monarch/api";
import { Link } from "@tanstack/react-router";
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

const legacyKey = (viewerId: string) => `monarch.roomDisplay.${encodeURIComponent(viewerId)}`;
const maxGames = 20;
const allFields: Field[] = [
  "board",
  ...Object.values(fields).flatMap((mode) => Object.values(mode)),
];

/** One storage key per viewer; it holds the overrides of their most recent games only. */
export function roomDisplayKey(viewerId: string) {
  return `monarch.roomDisplay.v2.${encodeURIComponent(viewerId)}`;
}

/** Games in write order, oldest first; the oldest are evicted beyond `maxGames`. */
type Saved = Map<string, Overrides>;

function cleanOverrides(raw: unknown): Overrides {
  const clean: Overrides = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const field of allFields) {
    const id: unknown = Object.getOwnPropertyDescriptor(raw, field)?.value;
    if (typeof id === "string" && id) clean[field] = id;
  }
  return clean;
}

function readSaved(key: string): Saved {
  const saved: Saved = new Map();
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!raw || typeof raw !== "object") return saved;
    const games: unknown = Object.getOwnPropertyDescriptor(raw, "games")?.value;
    const order: unknown = Object.getOwnPropertyDescriptor(raw, "order")?.value;
    if (!games || typeof games !== "object" || !Array.isArray(order)) return saved;
    for (const id of order as unknown[]) {
      if (typeof id !== "string") continue;
      const overrides = cleanOverrides(Object.getOwnPropertyDescriptor(games, id)?.value);
      if (Object.keys(overrides).length) saved.set(id, overrides);
    }
  } catch {
    return new Map();
  }
  return new Map([...saved].slice(-maxGames));
}

function writeSaved(key: string, saved: Saved) {
  try {
    if (saved.size === 0) localStorage.removeItem(key);
    else
      localStorage.setItem(
        key,
        JSON.stringify({ games: Object.fromEntries(saved), order: [...saved.keys()] }),
      );
  } catch {
    // With storage disabled, the current room still uses the chosen appearance.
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
 * Local display choices of one viewer for one game. The default for everyone is the game's own
 * loadout (white player's board, each side's pieces from that player); an override changes only
 * this game on this device. Re-reads storage when the viewer or game changes. Until the catalog
 * has loaded (or when it fails) stored ids are used as they are: they were validated when saved
 * and the asset resolver falls back to defaults for unknown ids, so the saved look shows from
 * the first render instead of swapping in later.
 */
export function useRoomDisplay(viewerId: string, gameId: string, loadout?: GameLoadout) {
  const key = roomDisplayKey(viewerId);
  const read = () => readSaved(key).get(gameId) ?? {};
  const [state, setState] = useState(() => ({ key, gameId, overrides: read() }));
  let overrides = state.overrides;
  if (state.key !== key || state.gameId !== gameId) {
    overrides = read();
    setState({ key, gameId, overrides });
  }
  useEffect(() => {
    try {
      // The old global key made choices follow the player into every game; drop it.
      localStorage.removeItem(legacyKey(viewerId));
    } catch {
      // Storage may be unavailable.
    }
  }, [viewerId]);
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
      const saved = readSaved(prev.key);
      saved.delete(prev.gameId);
      if (Object.keys(next).length) saved.set(prev.gameId, next);
      writeSaved(prev.key, new Map([...saved].slice(-maxGames)));
      return { ...prev, overrides: next };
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
  const noteId = useId();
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
        Hiển thị phía tôi
      </button>
      {open && (
        <section
          id={id}
          aria-label="Hiển thị phía tôi trong ván"
          aria-describedby={noteId}
          className="room-display-panel absolute right-0 bottom-full z-30 mb-1 max-h-[min(60dvh,18rem)] w-64 max-w-full space-y-2 overflow-auto rounded-md border border-border bg-card p-3 text-sm shadow-lg"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">Hiển thị phía tôi · {mode.toUpperCase()}</h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Đóng hiển thị phía tôi"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              ×
            </Button>
          </div>
          <p id={noteId} className="text-xs text-muted-foreground">
            Chỉ đổi trên máy bạn, trong ván này. Mặc định: bàn của bên trắng, quân mỗi bên theo mẫu
            của người cầm quân đó.
          </p>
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
          <p className="text-xs">
            <Link to="/bo-suu-tap" className="font-semibold text-primary">
              Đổi mẫu mặc định
            </Link>{" "}
            <span className="text-muted-foreground">(áp dụng từ ván sau)</span>
          </p>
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

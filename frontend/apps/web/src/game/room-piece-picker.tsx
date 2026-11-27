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
type Field = (typeof fields)[BoardMode][Side];
type Overrides = Partial<Record<Field, string>>;
const kinds = { "2d": CatalogKind.PIECES_2D, "3d": CatalogKind.PIECES_3D };
const noItems: CatalogItem[] = [];

export function roomPieceKey(gameId: string, viewerId: string) {
  return `monarch.roomPieces.${encodeURIComponent(viewerId)}:${encodeURIComponent(gameId)}`;
}

function readOverrides(key: string): Overrides {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    const clean: Overrides = {};
    for (const mode of Object.values(fields)) {
      for (const field of Object.values(mode)) {
        const id: unknown = Object.getOwnPropertyDescriptor(saved, field)?.value;
        if (typeof id === "string" && id) clean[field] = id;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

/** A keyed BoardView mounts this once per viewer and game, including during replays. */
export function useRoomPieces(gameId: string, viewerId: string, loadout?: GameLoadout) {
  const key = roomPieceKey(gameId, viewerId);
  const [overrides, setOverrides] = useState(() => readOverrides(key));
  const query = useQuery(ShopService.method.listCatalog, {}, { enabled: !!viewerId, retry: false });
  const catalog = query.data?.items ?? noItems;
  const choices = useMemo(() => {
    const owned = catalog.filter((item) => item.owned);
    return {
      "2d": itemsOfKind(owned, kinds["2d"]),
      "3d": itemsOfKind(owned, kinds["3d"]),
    };
  }, [catalog]);

  function override(mode: BoardMode, side: Side) {
    const id = overrides[fields[mode][side]];
    return choices[mode].find((item) => item.id === id)?.id ?? "";
  }
  function current(mode: BoardMode, side: Side) {
    return override(mode, side) || loadout?.[fields[mode][side]] || "";
  }
  function matchName(mode: BoardMode, side: Side) {
    const id = loadout?.[fields[mode][side]];
    return catalog.find((item) => item.id === id && item.kind === kinds[mode])?.name;
  }
  function choose(mode: BoardMode, side: Side, id: string) {
    if (id && !choices[mode].some((item) => item.id === id)) return;
    const next = { ...overrides };
    const field = fields[mode][side];
    if (id) next[field] = id;
    else delete next[field];
    setOverrides(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      // With storage disabled, the current room still uses the chosen appearance.
    }
  }
  return {
    override,
    current,
    matchName,
    choose,
    choices,
    loading: query.isLoading,
    error: query.isError,
  };
}

type PickerProps = { mode: BoardMode; pieces: ReturnType<typeof useRoomPieces> };

export function RoomPiecePicker({ mode, pieces }: PickerProps) {
  const id = useId();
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
  return (
    <div ref={container}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="h-8 rounded-md border border-border px-2 text-xs font-semibold hover:bg-white/5"
        onClick={() => setOpen(!open)}
      >
        Mẫu quân
      </button>
      {open && (
        <section
          id={id}
          aria-label="Mẫu quân trong phòng"
          className="absolute right-0 bottom-full z-30 mb-1 max-h-[min(60dvh,18rem)] w-64 max-w-full space-y-2 overflow-auto rounded-md border border-border bg-card p-3 text-sm shadow-lg"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">Mẫu quân {mode.toUpperCase()}</h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Đóng chọn mẫu quân"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              ×
            </Button>
          </div>
          {(["white", "black"] as const).map((side) => {
            const name = pieces.matchName(mode, side);
            return (
              <label key={side} className="block space-y-1">
                <span>{side === "white" ? "Quân trắng" : "Quân đen"}</span>
                <select
                  className="block w-full rounded border border-border bg-background p-1.5"
                  value={pieces.override(mode, side)}
                  onChange={(event) => pieces.choose(mode, side, event.target.value)}
                >
                  <option value="">Theo ván{name ? ` · ${name}` : ""}</option>
                  {pieces.choices[mode].map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {pieces.loading && (
            <p role="status" className="text-xs">
              Đang tải bộ sưu tập…
            </p>
          )}
          {pieces.error && (
            <p role="status" className="text-xs">
              Chưa tải được bộ sưu tập.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

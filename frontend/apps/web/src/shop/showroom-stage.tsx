import { CatalogKind, type CatalogItem, type Loadout } from "@monarch/api";
import { Component, lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { Minus, Pause, Play, Plus } from "lucide-react";
import { useLocalBoardMode } from "@/board/use-board-mode";
import { LoadoutPreview } from "@/catalog/loadout-preview";
import { previewModeFor } from "@/catalog/preview-mode";
import { KIND_TABS } from "@/catalog/use-catalog";
import { FIELD } from "@/catalog/use-equip";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "./use-media-query";
import { useWheelGuard, ZoomHint, zoomCanvas } from "./wheel-guard";
import { create } from "@bufbuild/protobuf";
import { LoadoutSchema } from "@monarch/api";

const Showcase3D = lazy(() => import("@/shop/showcase-3d"));

/** Loadout with `item` swapped in over the viewer's own (or the default items for guests). */
export function previewLoadout(item: CatalogItem, all: CatalogItem[], mine: Loadout | undefined) {
  const base = (kind: CatalogKind) => all.find((i) => i.kind === kind && i.isDefault)?.id ?? "";
  const loadout = create(LoadoutSchema, {
    pieces3d: mine?.pieces3d || base(CatalogKind.PIECES_3D),
    pieces2d: mine?.pieces2d || base(CatalogKind.PIECES_2D),
    board: mine?.board || base(CatalogKind.BOARD),
  });
  const field = FIELD[item.kind];
  if (field) loadout[field] = item.id;
  return loadout;
}

class ShowcaseBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p role="alert" className="grid h-full place-items-center p-4 text-sm text-destructive">
        Không tải được cảnh 3D
      </p>
    );
  }
}

type View = "showcase" | "board";

/**
 * Square showcase that, like the board, leaves room for the stage chrome so the whole stage fits
 * the viewport (sticky on desktop): header 3.5rem + sticky offset, title, view switch, action row.
 */
const SHOWCASE_BOX =
  "mx-auto aspect-square w-[min(100%,max(14rem,calc(100dvh_-_var(--mk-banner-h,0px)_-_19rem)))]";

const toolBtn =
  "grid size-9 place-items-center rounded-md border border-border bg-black/50 text-foreground hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-primary";

function ViewSwitch({ view, onChange }: { view: View; onChange(v: View): void }) {
  const options: { value: View; label: string }[] = [
    { value: "showcase", label: "Trưng bày" },
    { value: "board", label: "Trên bàn" },
  ];
  return (
    <div role="group" aria-label="Kiểu xem" className="flex gap-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={view === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-8 rounded-md border px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-primary",
            view === o.value
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border hover:bg-white/5",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The 3D region. Keyed by item so its mode state and WebGL context reset when the item changes. */
function StageView({ item, loadout }: { item: CatalogItem; loadout: Loadout }) {
  const is3dSet = item.kind === CatalogKind.PIECES_3D;
  const [view, setView] = useState<View>(is3dSet ? "showcase" : "board");
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [rotating, setRotating] = useState(!reduced);
  // Local mode: previewing never overwrites the stored 2D/3D preference.
  const mode = useLocalBoardMode(previewModeFor(item.kind));
  const rootRef = useRef<HTMLDivElement>(null);
  const { hint } = useWheelGuard(rootRef);
  const no3d = is3dSet && !mode.webgl;
  const showcase = is3dSet && view === "showcase" && mode.webgl;
  const has3d = !no3d && (showcase || mode.mode === "3d");

  return (
    <div className="space-y-2">
      {is3dSet && mode.webgl ? <ViewSwitch view={view} onChange={setView} /> : null}
      <div ref={rootRef} className="relative">
        {showcase ? (
          <div className={`${SHOWCASE_BOX} relative overflow-hidden rounded-md`}>
            <ShowcaseBoundary>
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-label="Đang tải cảnh 3D"
                    className="absolute inset-0 animate-pulse bg-black/30 motion-reduce:animate-none"
                  />
                }
              >
                <Showcase3D setId={item.id} autoRotate={rotating && !reduced} />
              </Suspense>
            </ShowcaseBoundary>
          </div>
        ) : (
          <LoadoutPreview
            size="lg"
            loadout={loadout}
            {...mode}
            unavailable={no3d ? "Thiết bị không hỗ trợ xem 3D" : undefined}
          />
        )}
        {has3d ? (
          <div className="absolute top-2 right-2 z-10 flex flex-col gap-1">
            <button
              type="button"
              aria-label="Phóng to"
              className={toolBtn}
              onClick={() => zoomCanvas(rootRef.current, "in")}
            >
              <Plus className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Thu nhỏ"
              className={toolBtn}
              onClick={() => zoomCanvas(rootRef.current, "out")}
            >
              <Minus className="size-4" aria-hidden />
            </button>
            {showcase && !reduced ? (
              <button
                type="button"
                aria-label="Tự xoay"
                aria-pressed={rotating}
                className={toolBtn}
                onClick={() => setRotating((r) => !r)}
              >
                {rotating ? (
                  <Pause className="size-4" aria-hidden />
                ) : (
                  <Play className="size-4" aria-hidden />
                )}
              </button>
            ) : null}
          </div>
        ) : null}
        {has3d ? <ZoomHint show={hint} /> : null}
      </div>
    </div>
  );
}

/** Night-blue stage: item title, a 3D (or board) view and the action row. Mount only when visible. */
export function ShowroomStage({
  item,
  allItems,
  loadout,
  status,
  actions,
  className,
  hideTitle = false,
}: {
  item: CatalogItem;
  allItems: CatalogItem[];
  /** The viewer's own loadout (undefined for guests / while loading). */
  loadout: Loadout | undefined;
  /** Price or state label shown beside the title. */
  status?: string;
  actions: ReactNode;
  className?: string;
  /** Inside a dialog that already names the item, only the kind and status are shown. */
  hideTitle?: boolean;
}) {
  const kindLabel = KIND_TABS.find((t) => t.kind === item.kind)?.label;
  return (
    <section
      aria-label={`Sân khấu ${item.name}`}
      className={cn(
        "space-y-3 rounded-lg border border-border p-4 [background:radial-gradient(ellipse_at_50%_40%,#16302f_0%,#0a1213_70%)]",
        className,
      )}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3">
        <div className="min-w-0">
          {hideTitle ? null : (
            <h2 className="truncate font-heading text-lg text-primary">{item.name}</h2>
          )}
          <p className="text-xs text-muted-foreground">{kindLabel}</p>
        </div>
        {status ? <span className="text-sm font-semibold">{status}</span> : null}
      </header>
      <StageView key={item.id} item={item} loadout={previewLoadout(item, allItems, loadout)} />
      <div className="flex flex-wrap items-center justify-between gap-2">{actions}</div>
    </section>
  );
}

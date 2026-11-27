import { Component, type CSSProperties, type ReactNode, type Ref } from "react";
import "./zone-panel-frame.css";
import { ZONE_PANELS } from "./zone-panels";
import type { LobbyZone, ZoneId } from "./zones";

/** Keeps a broken panel from taking the hall or the page down with it. */
class PanelBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p>Không tải được bảng này.</p>
        <button
          type="button"
          className="rounded-md border px-3 py-1"
          onClick={() => this.setState({ failed: false })}
        >
          Thử lại
        </button>
      </div>
    );
  }
}

/**
 * A zone's panel with its heading and close button. The hall shows it as a drawer / bottom sheet
 * (via `className`); the page shows it as a plain card when the 3D hall is unavailable.
 */
export function ZonePanelFrame({
  zone,
  onClose,
  className,
  headingRef,
  panelRef,
  panelStyle,
  ignoreHallKeys,
}: {
  zone: LobbyZone;
  onClose(): void;
  className?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  panelRef?: Ref<HTMLElement>;
  /** Inline style for the panel (the interior scene fits it over the 3D board). */
  panelStyle?: CSSProperties;
  /** Marks the panel so the hall's WASD handling leaves keys typed inside it alone. */
  ignoreHallKeys?: boolean;
}) {
  const Panel = ZONE_PANELS[zone.id as ZoneId];
  return (
    <section
      role="region"
      aria-label={`Bảng khu ${zone.title}`}
      ref={panelRef}
      className={className}
      style={panelStyle}
      data-hall-ignore-keys={ignoreHallKeys ? "" : undefined}
    >
      <header className="zone-panel__head">
        <div>
          <h2 ref={headingRef} tabIndex={-1} className="font-heading text-lg outline-none">
            {zone.title}
          </h2>
          <p className="text-sm text-muted-foreground">{zone.summary}</p>
        </div>
        <button type="button" aria-label="Đóng bảng" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="zone-panel__body">
        <PanelBoundary key={zone.id}>
          <Panel />
        </PanelBoundary>
      </div>
    </section>
  );
}

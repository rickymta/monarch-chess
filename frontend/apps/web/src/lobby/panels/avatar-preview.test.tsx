import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOOK, withOutfit } from "../avatar";

const hasWebGL = vi.fn(() => false);
vi.mock("@/board/use-board-mode", () => ({ hasWebGL: () => hasWebGL() }));
const mount = vi.fn();
vi.mock("./avatar-preview-3d", () => ({ mountAvatarPreview: (...a: unknown[]) => mount(...a) }));

import { AvatarPreview, describeLook } from "./avatar-preview";

beforeEach(() => {
  hasWebGL.mockReset().mockReturnValue(false);
  mount.mockReset();
});

describe("AvatarPreview", () => {
  it("falls back to the SVG without WebGL", () => {
    render(<AvatarPreview look={DEFAULT_LOOK} />);
    expect(screen.getByRole("img").tagName.toLowerCase()).toBe("svg");
    expect(mount).not.toHaveBeenCalled();
  });

  it("mounts the 3D canvas with a label describing the look", async () => {
    hasWebGL.mockReturnValue(true);
    mount.mockReturnValue({ setLook: vi.fn(), dispose: vi.fn() });
    const look = withOutfit(DEFAULT_LOOK, "hoang-gia");
    const { container } = render(<AvatarPreview look={look} />);
    await waitFor(() => expect(mount).toHaveBeenCalled());
    const canvas = container.querySelector("canvas");
    expect(canvas?.getAttribute("aria-label")).toBe(describeLook(look));
    expect(describeLook(look)).toContain("Hoàng gia");
  });

  it("exposes a single image to assistive tech while the canvas loads", async () => {
    hasWebGL.mockReturnValue(true);
    mount.mockReturnValue({ setLook: vi.fn(), dispose: vi.fn() });
    render(<AvatarPreview look={DEFAULT_LOOK} />);
    await waitFor(() => expect(mount).toHaveBeenCalled());
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img").tagName.toLowerCase()).toBe("canvas");
  });

  it("returns to the SVG when the 3D module reports failure", async () => {
    hasWebGL.mockReturnValue(true);
    mount.mockImplementation((_c, _l, cb: { onFail(): void }) => {
      cb.onFail();
      return { setLook: vi.fn(), dispose: vi.fn() };
    });
    const { container } = render(<AvatarPreview look={DEFAULT_LOOK} />);
    await waitFor(() => expect(container.querySelector("canvas")).toBeNull());
    expect(screen.getByRole("img").tagName.toLowerCase()).toBe("svg");
  });

  it("updates in place and disposes on unmount", async () => {
    hasWebGL.mockReturnValue(true);
    const h = { setLook: vi.fn(), dispose: vi.fn() };
    mount.mockReturnValue(h);
    const { rerender, unmount } = render(<AvatarPreview look={DEFAULT_LOOK} />);
    await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
    const next = withOutfit(DEFAULT_LOOK, "the-thao");
    rerender(<AvatarPreview look={next} />);
    expect(h.setLook).toHaveBeenLastCalledWith(next);
    expect(mount).toHaveBeenCalledTimes(1);
    unmount();
    expect(h.dispose).toHaveBeenCalled();
  });
});

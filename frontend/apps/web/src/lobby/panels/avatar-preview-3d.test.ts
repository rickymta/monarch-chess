import { describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("three", async (orig) => {
  const t = await orig<typeof import("three")>();
  class FakeRenderer {
    setClearColor() {}
    dispose() {
      calls.push("dispose");
    }
    forceContextLoss() {
      calls.push("forceContextLoss");
    }
  }
  class FakePmrem {
    fromScene() {
      return { texture: {}, dispose() {} };
    }
    dispose() {}
  }
  return { ...t, WebGLRenderer: FakeRenderer, PMREMGenerator: FakePmrem };
});
vi.mock("three/addons/environments/RoomEnvironment.js", () => ({
  RoomEnvironment: class {
    dispose() {}
  },
}));
vi.mock("../models/character-model", async () => {
  const { Group } = await import("three");
  return {
    createCharacter: () => ({
      root: new Group(),
      play() {},
      setLook() {},
      update() {},
      dispose() {},
    }),
  };
});

import { DEFAULT_LOOK } from "../avatar";
import { mountAvatarPreview } from "./avatar-preview-3d";

describe("mountAvatarPreview", () => {
  it("releases the GL context on dispose", () => {
    const h = mountAvatarPreview(document.createElement("canvas"), DEFAULT_LOOK, {
      onReady() {},
      onFail() {},
    });
    h.dispose();
    h.dispose();
    expect(calls).toEqual(["dispose", "forceContextLoss"]);
  });
});

import { describe, expect, it } from "vitest";
import { REQUIRED_BONES } from "../../../../apps/web/src/lobby/models/model-spec.ts";
import { canonicalKey, mapBones, swapSides, tokens, type Joint } from "./bone-map.ts";

type Spec = [name: string, parent: string | null, pos?: [number, number, number]];

function tree(specs: Spec[]): Joint[] {
  const index = new Map(specs.map((s, i) => [s[0], i]));
  return specs.map(([name, parent, pos], i) => ({
    name,
    parent: parent === null ? -1 : index.get(parent)!,
    pos: pos ?? [0, i * 0.1, 0],
  }));
}

/** Mixamo-style T-pose skeleton; `p` is the name prefix. */
function mixamo(p: string): Joint[] {
  const specs: Spec[] = [
    [`${p}Hips`, null, [0, 1, 0]],
    [`${p}Spine`, `${p}Hips`, [0, 1.1, 0]],
    [`${p}Spine1`, `${p}Spine`, [0, 1.2, 0]],
    [`${p}Spine2`, `${p}Spine1`, [0, 1.3, 0]],
    [`${p}Neck`, `${p}Spine2`, [0, 1.5, 0]],
    [`${p}Head`, `${p}Neck`, [0, 1.6, 0]],
    [`${p}HeadTop_End`, `${p}Head`, [0, 1.8, 0]],
  ];
  for (const [side, x] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    specs.push(
      [`${p}${side}Shoulder`, `${p}Spine2`, [0.1 * x, 1.45, 0]],
      [`${p}${side}Arm`, `${p}${side}Shoulder`, [0.2 * x, 1.45, 0]],
      [`${p}${side}ForeArm`, `${p}${side}Arm`, [0.5 * x, 1.45, 0]],
      [`${p}${side}Hand`, `${p}${side}ForeArm`, [0.8 * x, 1.45, 0]],
      [`${p}${side}HandIndex1`, `${p}${side}Hand`, [0.9 * x, 1.45, 0]],
      [`${p}${side}UpLeg`, `${p}Hips`, [0.1 * x, 0.95, 0]],
      [`${p}${side}Leg`, `${p}${side}UpLeg`, [0.1 * x, 0.5, 0]],
      [`${p}${side}Foot`, `${p}${side}Leg`, [0.1 * x, 0.1, 0]],
      [`${p}${side}ToeBase`, `${p}${side}Foot`, [0.1 * x, 0.02, 0.15]],
      [`${p}${side}Toe_End`, `${p}${side}ToeBase`, [0.1 * x, 0.02, 0.22]],
    );
  }
  return tree(specs);
}

const standardOf = (joints: Joint[]) => {
  const r = mapBones(joints);
  return { ...r, byName: new Map([...r.names].map(([i, n]) => [joints[i]!.name, n])) };
};

describe("canonicalKey", () => {
  it("drops the Mixamo prefix variants", () => {
    for (const n of [
      "mixamorig:Hips",
      "mixamorig1:Hips",
      "mixamorigHips",
      "mixamorig_Hips",
      "Hips",
    ]) {
      expect(canonicalKey(n)).toBe("hips");
    }
    expect(canonicalKey("mixamorig2:LeftToe_End")).toBe("lefttoeend");
  });
});

describe("mapBones (dictionary)", () => {
  for (const prefix of ["mixamorig:", "mixamorig1:", "mixamorig", ""]) {
    it(`maps every required bone with prefix "${prefix}"`, () => {
      const r = standardOf(mixamo(prefix));
      expect(r.missing).toEqual([]);
      expect(r.heuristic).toEqual([]);
      expect(r.byName.get(`${prefix}Hips`)).toBe("pelvis");
      expect(r.byName.get(`${prefix}Spine1`)).toBe("spine_02");
      expect(r.byName.get(`${prefix}LeftUpLeg`)).toBe("thigh_l");
      expect(r.byName.get(`${prefix}RightToeBase`)).toBe("ball_r");
      expect(r.byName.get(`${prefix}LeftHandIndex1`)).toBe("index_01_l");
      const mapped = new Set(r.names.values());
      for (const b of REQUIRED_BONES) if (b !== "root") expect(mapped.has(b)).toBe(true);
    });
  }

  it("understands the Meshy spelling (Spine01/Spine02, lower-case neck)", () => {
    const joints = mixamo("").map((j) => ({
      ...j,
      name: { Spine1: "Spine01", Spine2: "Spine02", Neck: "neck" }[j.name] ?? j.name,
    }));
    const r = standardOf(joints);
    expect(r.missing).toEqual([]);
    expect(r.byName.get("Spine02")).toBe("spine_03");
    expect(r.byName.get("neck")).toBe("neck_01");
  });

  it("swaps sides", () => {
    const r = mapBones(mixamo(""));
    const before = new Map(r.names);
    swapSides(r.names);
    for (const [i, n] of before) {
      if (n === "hand_l") expect(r.names.get(i)).toBe("hand_r");
      if (n === "pelvis") expect(r.names.get(i)).toBe("pelvis");
    }
  });
});

describe("mapBones (heuristic)", () => {
  /** Names no dictionary knows (Tripo-like guesses), including L_/R_ prefixes. */
  function foreign(drop: (name: string) => boolean = () => false): Joint[] {
    const specs: Spec[] = [
      ["Hip", null, [0, 1, 0]],
      ["Spine", "Hip", [0, 1.1, 0]],
      ["Chest", "Spine", [0, 1.2, 0]],
      ["UpperChest", "Chest", [0, 1.3, 0]],
      ["Neck", "UpperChest", [0, 1.5, 0]],
      ["Head", "Neck", [0, 1.6, 0]],
      ["Head_end", "Head", [0, 1.8, 0]],
    ];
    for (const [s, x] of [
      ["L", 1],
      ["R", -1],
    ] as const) {
      specs.push(
        [`${s}_Shoulder`, "UpperChest", [0.1 * x, 1.45, 0]],
        [`${s}_UpperArm`, `${s}_Shoulder`, [0.2 * x, 1.45, 0]],
        [`${s}_LowerArm`, `${s}_UpperArm`, [0.5 * x, 1.45, 0]],
        [`${s}_Hand`, `${s}_LowerArm`, [0.8 * x, 1.45, 0]],
        [`${s}_Finger1`, `${s}_Hand`, [0.9 * x, 1.45, 0]],
        [`${s}_Thigh`, "Hip", [0.1 * x, 0.95, 0]],
        [`${s}_Calf`, `${s}_Thigh`, [0.1 * x, 0.5, 0]],
        [`${s}_Foot`, `${s}_Calf`, [0.1 * x, 0.1, 0]],
        [`${s}_Toes`, `${s}_Foot`, [0.1 * x, 0.02, 0.15]],
      );
    }
    return tree(specs.filter((x) => !drop(x[0])));
  }

  it("maps keyword names with L_/R_ sides and a three-bone spine", () => {
    const joints = foreign();
    const r = standardOf(joints);
    expect(r.missing).toEqual([]);
    expect(r.heuristic.length).toBeGreaterThan(15);
    expect(r.byName.get("Hip")).toBe("pelvis");
    expect([r.byName.get("Spine"), r.byName.get("Chest"), r.byName.get("UpperChest")]).toEqual([
      "spine_01",
      "spine_02",
      "spine_03",
    ]);
    expect(r.byName.get("Neck")).toBe("neck_01");
    expect(r.byName.get("L_Shoulder")).toBe("clavicle_l");
    expect(r.byName.get("R_LowerArm")).toBe("lowerarm_r");
    expect(r.byName.get("L_Calf")).toBe("calf_l");
    expect(r.byName.get("R_Toes")).toBe("ball_r");
    expect(r.byName.get("Head_end")).toBeUndefined();
  });

  it("falls back to the sign of x when the names carry no side", () => {
    const joints = foreign().map((j) => ({
      ...j,
      name:
        j.name.replace(/^[LR]_/, "") + (j.name[1] === "_" ? (j.name[0] === "L" ? "_a" : "_b") : ""),
    }));
    // Names are now e.g. Hand_a / Hand_b: no L/R token left.
    const r = standardOf(joints);
    expect(r.missing).toEqual([]);
    expect(r.byName.get("Hand_a")).toBe("hand_l"); // +X = left
    expect(r.byName.get("Hand_b")).toBe("hand_r");
  });

  it("works from hierarchy alone for the spine (no spine keywords)", () => {
    const joints = foreign().map((j) =>
      ["Spine", "Chest", "UpperChest"].includes(j.name)
        ? { ...j, name: `Bone${j.name.length}x${j.parent}` }
        : j,
    );
    const r = standardOf(joints);
    expect(r.missing).toEqual([]);
  });

  it("lists missing required bones", () => {
    const joints = foreign((n) => n.endsWith("_Toes"));
    const r = mapBones(joints);
    expect(r.missing).toEqual(["ball_l", "ball_r"]);
  });

  it("tokenises camelCase and separators", () => {
    expect(tokens("mixamorig:LeftUpLeg")).toEqual(["left", "up", "leg"]);
    expect(tokens("Bip001 L Forearm")).toEqual(["l", "forearm"]);
  });
});

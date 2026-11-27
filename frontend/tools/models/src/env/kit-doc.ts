import type { Document } from "@gltf-transform/core";
import { addPiece, newDoc, type Parts } from "./doc.ts";
import { Geo } from "./geom.ts";
import { buildKit } from "./kit.ts";
import { kitMaterials, KIT_MATERIALS } from "./materials.ts";

function toParts(g: Geo): Parts {
  const col = new Float32Array(g.vcount * 4);
  for (let i = 0; i < g.vcount; i++) {
    const a = 0.38 + 0.62 * (g.ao[i] ?? 1);
    col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = a;
    col[i * 4 + 3] = 1;
  }
  return {
    pos: new Float32Array(g.pos),
    nrm: new Float32Array(g.nrm),
    uv: new Float32Array(g.uv),
    col,
    idx: new Uint32Array(g.idx),
  };
}

export interface KitBuild {
  doc: Document;
  windingErrors: Record<string, number>;
}

/** Builds the kit document (all pieces + the hidden material library). */
export async function buildKitDoc(detail: 0 | 1): Promise<KitBuild> {
  const { doc, scene, buffer } = newDoc();
  const mats = await kitMaterials(doc);
  const windingErrors: Record<string, number> = {};
  for (const piece of buildKit(detail)) {
    let bad = 0;
    for (const g of piece.parts.values()) bad += g.windingErrors();
    if (bad) windingErrors[piece.name] = bad;
    addPiece(
      doc,
      scene,
      buffer,
      piece.name,
      [...piece.parts].map(([m, g]) => [mats.get(m)!, toParts(g)]),
      { kit: true },
    );
  }
  // Hidden material library: one 1 cm quad per material so every material survives pruning.
  const lib: [ReturnType<typeof mats.get> & object, Parts][] = [];
  for (const name of KIT_MATERIALS) {
    const q = new Geo();
    q.poly(
      [
        [-0.005, 0, 0],
        [0.005, 0, 0],
        [0.005, 0.01, 0],
        [-0.005, 0.01, 0],
      ],
      [0, 0, 1],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    );
    q.ao = [1, 1, 1, 1];
    lib.push([mats.get(name)!, toParts(q)]);
  }
  addPiece(doc, scene, buffer, "Kit__MaterialLibrary", lib, {
    hidden: true,
    materialLibrary: true,
  });
  return { doc, windingErrors };
}

import type { LobbyZone } from "../zones";

/** Where the player reappears when leaving a zone: just outside its pad, facing the hall. */
export interface DoorSpot {
  x: number;
  z: number;
  /** Character yaw (0 faces +z) looking away from the pad, towards the hall centre. */
  yaw: number;
}

/** Distance from the pad edge; more than the player's radius, so the pad is not re-entered. */
export const DOOR_GAP = 1.1;

/**
 * The "door" of a zone: the midpoint of the pad edge nearest the hall centre, pushed `DOOR_GAP`
 * out towards the centre.
 */
export function doorSpot(zone: LobbyZone): DoorSpot {
  const [cx, cz] = zone.center;
  const [w, d] = zone.size;
  const dx = Math.abs(cx) - w / 2;
  const dz = Math.abs(cz) - d / 2;
  if (dx > 0 && (dz <= 0 || dx < dz)) {
    const s = Math.sign(cx);
    return { x: cx - s * (w / 2 + DOOR_GAP), z: cz, yaw: -s * (Math.PI / 2) };
  }
  const s = Math.sign(cz) || 1;
  return { x: cx, z: cz - s * (d / 2 + DOOR_GAP), yaw: s > 0 ? Math.PI : 0 };
}

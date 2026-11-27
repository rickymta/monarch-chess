import { STATUE } from "../hall/layout";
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

/** A door closer than this to the centre statue slides along the pad edge, out of its shadow. */
export const STATUE_CLEARANCE = 3.2;

/**
 * The "door" of a zone: the midpoint of the pad edge nearest the hall centre, pushed `DOOR_GAP`
 * out towards the centre. If that spot sits right behind the centre statue (which would hide the
 * player from the follow camera), it slides sideways along the edge.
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
  const z = cz - s * (d / 2 + DOOR_GAP);
  let x = cx;
  if (Math.hypot(x - STATUE.x, z - STATUE.z) < STATUE_CLEARANCE) {
    // Slide towards the side with more room, staying within the pad's width.
    const side = cx >= STATUE.x ? 1 : -1;
    x = cx + side * Math.min(w / 2 - 1, STATUE_CLEARANCE);
  }
  return { x, z, yaw: s > 0 ? Math.PI : 0 };
}

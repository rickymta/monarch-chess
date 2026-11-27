/**
 * Pure rules for how the hall reacts to the zone the player steps into.
 */

/**
 * Whether stepping onto `entered`'s pad should start its interior (or open-zone camera).
 * While a requested walk (menu, label, deep link) is heading for `destination`, pads crossed on
 * the way do not trigger anything: only the destination does. Free walking and click-to-floor
 * (no destination) can enter whatever pad they reach.
 */
export function mayEnterZone(
  entered: string,
  walk: { target: boolean; destination: string | null },
): boolean {
  return !(walk.target && walk.destination !== null && walk.destination !== entered);
}

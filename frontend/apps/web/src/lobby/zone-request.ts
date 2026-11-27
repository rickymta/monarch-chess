/**
 * A tiny bridge from the menu to the 3D hall: "the user asked for this zone". The URL (`?khu=`)
 * says which panel is open, but only a request tells the hall the user clicked again, so the
 * character walks there even when the URL already names the zone.
 */
export type ZoneRequestOptions = { keyboard: boolean };
type Listener = (id: string, opts: ZoneRequestOptions) => void;

const listeners = new Set<Listener>();

export function requestZone(id: string, opts: ZoneRequestOptions) {
  for (const l of [...listeners]) l(id, opts);
}

export function onZoneRequest(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

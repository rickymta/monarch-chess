/** Bump when the thumbnail look changes, so stored images are rendered again. */
export const THUMB_STYLE = 3;
/** Edge of the square thumbnail, in pixels. */
export const THUMB_PX = 256;

export function thumbKey(id: string, version: number, px: number): string {
  return `v${THUMB_STYLE}:${id}:${version}:${px}`;
}

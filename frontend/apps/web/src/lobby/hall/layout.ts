import type { Obstacle } from "./controls";

/** Fixed furniture of the hall that is not a zone prop: shared so tests can check clearances. */
export const STATUE = { x: 0, z: -4, plinthRadius: 1.0 } as const;

export const COLUMN_SPOTS: readonly (readonly [number, number])[] = [
  ...[-12, 0, 12].flatMap((z): [number, number][] => [
    [-17.8, z],
    [17.8, z],
  ]),
  ...[-7, 7].flatMap((x): [number, number][] => [
    [x, -13.8],
    [x, 13.8],
  ]),
];

export const COLUMN_RADIUS = 0.75;
export const STATUE_BLOCK_RADIUS = 1.25;

/** Blocking circles for the columns and the statue. */
export function fixtureObstacles(): Obstacle[] {
  return [
    ...COLUMN_SPOTS.map(([x, z]) => ({ x, z, r: COLUMN_RADIUS })),
    { x: STATUE.x, z: STATUE.z, r: STATUE_BLOCK_RADIUS },
  ];
}

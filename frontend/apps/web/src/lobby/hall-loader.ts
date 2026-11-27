/** The lazy import of the 3D hall, in its own module so tests can replace it. */
export const loadHall = () => import("./hall/lobby-hall");

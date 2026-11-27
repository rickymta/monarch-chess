import { useSyncExternalStore } from "react";

/** Which leaderboard the podium shows: follows the tabs of the leaderboard panel. Memory only. */
export type PodiumControl = "bullet" | "blitz" | "rapid";
export type PodiumKind = "elo" | "mua";
export interface PodiumBoard {
  kind: PodiumKind;
  control: PodiumControl;
}

const DEFAULT_BOARD: PodiumBoard = { kind: "elo", control: "blitz" };

let board = DEFAULT_BOARD;
const listeners = new Set<() => void>();

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function getPodiumBoard(): PodiumBoard {
  return board;
}

export function setPodiumBoard(next: Partial<PodiumBoard>): void {
  const merged = { ...board, ...next };
  if (merged.kind === board.kind && merged.control === board.control) return;
  board = merged;
  listeners.forEach((l) => l());
}

export function usePodiumBoard(): [PodiumBoard, (next: Partial<PodiumBoard>) => void] {
  return [useSyncExternalStore(subscribe, getPodiumBoard), setPodiumBoard];
}

/** Test helper. */
export function resetPodiumBoard(): void {
  board = DEFAULT_BOARD;
  listeners.forEach((l) => l());
}

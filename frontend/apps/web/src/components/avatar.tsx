import {
  ChessBishop,
  ChessKing,
  ChessKnight,
  ChessPawn,
  ChessQueen,
  ChessRook,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/** Avatars the backend accepts, in picker order, with their Vietnamese names. */
export const AVATARS = [
  { value: "pawn", label: "Tốt", icon: ChessPawn },
  { value: "knight", label: "Mã", icon: ChessKnight },
  { value: "bishop", label: "Tượng", icon: ChessBishop },
  { value: "rook", label: "Xe", icon: ChessRook },
  { value: "queen", label: "Hậu", icon: ChessQueen },
  { value: "king", label: "Vua", icon: ChessKing },
] as const satisfies readonly { value: string; label: string; icon: LucideIcon }[];

export function Avatar({ value, size = 40 }: { value: string; size?: number }) {
  const Icon = (AVATARS.find((a) => a.value === value) ?? AVATARS[0]).icon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full border bg-background text-primary",
      )}
      style={{ width: size, height: size }}
    >
      <Icon size={Math.round(size * 0.6)} />
    </span>
  );
}

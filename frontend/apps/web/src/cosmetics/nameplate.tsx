import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { resolveNameplate } from "./nameplates";
import "./cosmetics.css";

/** A name in the sender's plate: `floating` above a character, `inline` inside chat. */
export function Nameplate({
  plateId,
  variant = "inline",
  className,
  children,
}: {
  plateId?: string;
  variant?: "floating" | "inline";
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "nameplate",
        `nameplate--${variant}`,
        resolveNameplate(plateId).className,
        className,
      )}
    >
      {children}
    </span>
  );
}

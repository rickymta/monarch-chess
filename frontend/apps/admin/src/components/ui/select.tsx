import type { SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Native select styled like Input; children are <option>s. */
export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "h-9 w-full rounded-md border bg-background px-3 text-sm text-foreground outline-none focus:border-primary",
        className,
      )}
      {...props}
    />
  );
}

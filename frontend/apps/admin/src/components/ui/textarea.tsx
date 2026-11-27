import type { TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary",
        className,
      )}
      {...props}
    />
  );
}

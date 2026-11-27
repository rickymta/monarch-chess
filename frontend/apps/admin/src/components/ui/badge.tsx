import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-full border px-2 py-0.5 text-xs", {
  variants: {
    tone: {
      default: "text-muted-foreground",
      primary: "border-primary text-primary",
      danger: "border-destructive text-destructive",
    },
  },
  defaultVariants: { tone: "default" },
});

type Props = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, ...props }: Props) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

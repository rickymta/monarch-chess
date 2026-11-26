import type { HTMLAttributes } from "react";

export function Card({ style, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      style={{
        background: "var(--mk-surface)",
        border: "1px solid var(--mk-border)",
        borderRadius: "var(--mk-radius)",
        padding: 16,
        color: "var(--mk-text)",
        ...style,
      }}
    />
  );
}

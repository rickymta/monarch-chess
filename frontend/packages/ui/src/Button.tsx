import type { ButtonHTMLAttributes } from "react";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost";
};

export function Button({ variant = "primary", style, ...props }: ButtonProps) {
  const base = {
    font: "600 14px var(--mk-font-body)",
    padding: "8px 16px",
    borderRadius: "var(--mk-radius)",
    cursor: "pointer",
    border: "1px solid var(--mk-gold)",
    background: variant === "primary" ? "var(--mk-gold)" : "transparent",
    color: variant === "primary" ? "var(--mk-bg)" : "var(--mk-gold)",
  } as const;
  return <button {...props} style={{ ...base, ...style }} />;
}

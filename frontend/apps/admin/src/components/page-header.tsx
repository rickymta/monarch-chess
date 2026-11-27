import type { ReactNode } from "react";

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex items-center justify-between gap-4">
      <h1 className="font-heading text-2xl text-primary">{title}</h1>
      {actions}
    </div>
  );
}

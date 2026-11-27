import { Link } from "@tanstack/react-router";
import { Crown } from "lucide-react";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";

/** Centered card frame shared by every auth page (these routes have no app layout). */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <Link to="/" className="mb-4 flex items-center gap-2 font-heading text-lg text-primary">
          <Crown size={20} /> Monarch
        </Link>
        <h1 className="mb-4 font-heading text-xl text-foreground">{title}</h1>
        {children}
      </Card>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function FormError({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {text}
    </p>
  );
}

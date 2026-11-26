import { Card } from "@/components/ui/card";

export function PlaceholderPage({ title, note }: { title: string; note?: string }) {
  return (
    <div>
      <h1 className="mb-4 font-heading text-2xl text-primary">{title}</h1>
      <Card className="text-muted-foreground">{note ?? "Đang xây dựng."}</Card>
    </div>
  );
}

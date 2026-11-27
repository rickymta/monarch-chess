import { Card } from "@/components/ui/card";

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <Card className="mx-auto max-w-xl text-center">
      <h1 className="font-heading text-xl text-primary">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Đang xây dựng.</p>
    </Card>
  );
}

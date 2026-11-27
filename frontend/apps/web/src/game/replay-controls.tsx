import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  ply: number;
  total: number;
  onChange(ply: number): void;
}

export function ReplayControls({ ply, total, onChange }: Props) {
  const items = [
    { label: "Về đầu", icon: ChevronsLeft, to: 0, off: ply <= 0 },
    { label: "Nước trước", icon: ChevronLeft, to: ply - 1, off: ply <= 0 },
    { label: "Nước sau", icon: ChevronRight, to: ply + 1, off: ply >= total },
    { label: "Tới cuối", icon: ChevronsRight, to: total, off: ply >= total },
  ];
  return (
    <div className="flex justify-center gap-2" role="group" aria-label="Xem lại ván">
      {items.map(({ label, icon: Icon, to, off }) => (
        <Button
          key={label}
          variant="outline"
          size="icon"
          aria-label={label}
          disabled={off}
          onClick={() => onChange(to)}
        >
          <Icon size={18} />
        </Button>
      ))}
    </div>
  );
}

import { Flag } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Flag + "Báo cáo" trigger shared by the profile page and the game player bar. */
export function ReportButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick}>
      <Flag aria-hidden="true" size={14} />
      Báo cáo
    </Button>
  );
}

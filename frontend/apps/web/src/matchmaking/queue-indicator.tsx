import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQueue, useWaitedLabel } from "./use-queue";

/** Top-bar chip shown on every page while the player waits for a match. */
export function QueueIndicator() {
  const { queue, leave, pending } = useQueue();
  const waited = useWaitedLabel(queue?.joinedAtMs);
  if (!queue) return null;
  return (
    <span className="flex items-center gap-1 rounded-md border border-primary px-2 py-1 text-xs text-primary">
      Đang tìm trận {waited}
      <Button
        variant="ghost"
        size="icon"
        className="h-5 w-5"
        aria-label="Huỷ tìm trận"
        disabled={pending}
        onClick={() => void leave()}
      >
        <X size={14} />
      </Button>
    </span>
  );
}

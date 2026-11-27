import { useMutation } from "@connectrpc/connect-query";
import { ReportReason, ReportService, type UserSummary } from "@monarch/api";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/toast";
import { errorMessage } from "@/lib/errors";

/** Matches the backend limit on `details`. */
const MAX_DETAILS = 1000;

const REASONS: { value: ReportReason; label: string }[] = [
  { value: ReportReason.CHEATING, label: "Gian lận" },
  { value: ReportReason.ABUSE, label: "Lăng mạ, xúc phạm" },
  { value: ReportReason.STALLING, label: "Cố tình câu giờ" },
  { value: ReportReason.OTHER, label: "Khác" },
];

interface Props {
  open: boolean;
  onClose: () => void;
  target: UserSummary;
  gameId?: string;
}

export function ReportDialog({ open, onClose, target, gameId }: Props) {
  return (
    <Dialog open={open} title={`Báo cáo ${target.displayName}`} onClose={onClose}>
      {/* Mounted only while open so every opening starts with an empty form. */}
      {open ? <ReportForm onClose={onClose} target={target} gameId={gameId} /> : null}
    </Dialog>
  );
}

function ReportForm({ onClose, target, gameId }: Omit<Props, "open">) {
  const toast = useToast();
  const [reason, setReason] = useState<ReportReason>(ReportReason.UNSPECIFIED);
  const [details, setDetails] = useState("");
  const report = useMutation(ReportService.method.reportPlayer, {
    onSuccess: () => {
      toast.show("Đã gửi báo cáo. Quản trị viên sẽ xem xét.", "success");
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason === ReportReason.UNSPECIFIED) return;
    report.mutate({ userId: target.id, gameId: gameId ?? "", reason, details: details.trim() });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div role="radiogroup" aria-label="Lý do" className="space-y-1">
        {REASONS.map((r) => (
          <label key={r.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="report-reason"
              checked={reason === r.value}
              onChange={() => setReason(r.value)}
            />
            {r.label}
          </label>
        ))}
      </div>
      <div className="text-sm">
        <label htmlFor="report-details">Chi tiết (tuỳ chọn)</label>
        <textarea
          id="report-details"
          value={details}
          maxLength={MAX_DETAILS}
          rows={4}
          onChange={(e) => setDetails(e.target.value)}
          className="mt-1 w-full rounded-md border bg-background p-2 text-sm text-foreground outline-none focus:border-primary"
        />
        <span className="block text-right text-xs text-muted-foreground">
          {details.length}/{MAX_DETAILS}
        </span>
      </div>
      {report.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(report.error)}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Huỷ
        </Button>
        <Button type="submit" disabled={reason === ReportReason.UNSPECIFIED || report.isPending}>
          Gửi báo cáo
        </Button>
      </div>
    </form>
  );
}

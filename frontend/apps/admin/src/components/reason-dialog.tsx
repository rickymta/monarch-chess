import { useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";

export const MAX_REASON = 500;

type Props = {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  /** When true the confirm button stays disabled until a reason is typed. */
  requireReason: boolean;
  /** Extra fields shown above the reason (e.g. a points amount). */
  extra?: ReactNode;
  /** Extra reason to keep confirm disabled (e.g. an invalid amount in `extra`). */
  confirmDisabled?: boolean;
  /** Styles the confirm button as destructive (irreversible-looking actions). */
  destructive?: boolean;
  /** Field label; defaults to "Lý do". */
  label?: string;
  /** Max characters of the field; defaults to MAX_REASON. */
  maxLength?: number;
  /** Close without confirming. Also called after a successful confirm. */
  onClose: () => void;
  /** Receives the trimmed reason; a rejection keeps the dialog open and shows its message. */
  onConfirm: (reason: string) => Promise<unknown> | void;
};

/** Confirmation dialog for moderation actions that carry a reason. */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  requireReason,
  extra,
  confirmDisabled,
  destructive,
  label = "Lý do",
  maxLength = MAX_REASON,
  onClose,
  onConfirm,
}: Props) {
  const [reason, setReason] = useState("");
  const inputId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const trimmed = reason.trim();
  const invalid = requireReason && trimmed.length === 0;

  const close = () => {
    if (pending) return;
    setReason("");
    setError(undefined);
    onClose();
  };
  const submit = async () => {
    setPending(true);
    setError(undefined);
    try {
      await onConfirm(trimmed);
      setPending(false);
      setReason("");
      onClose();
    } catch (err) {
      setPending(false);
      setError(errorMessage(err));
      // The confirm button was focused and is disabled while pending; keep the keyboard in the dialog.
      requestAnimationFrame(() => fieldRef.current?.focus());
    }
  };

  return (
    <Dialog open={open} title={title} onClose={close}>
      {description && <p className="mb-3 text-sm text-muted-foreground">{description}</p>}
      {extra && <div className="mb-3">{extra}</div>}
      <label className="mb-1 block text-sm" htmlFor={inputId}>
        {label}
        {requireReason ? "" : " (không bắt buộc)"}
      </label>
      <Textarea
        id={inputId}
        ref={fieldRef}
        value={reason}
        maxLength={maxLength}
        onChange={(e) => setReason(e.target.value)}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={close} disabled={pending}>
          Huỷ
        </Button>
        <Button
          variant={destructive ? "destructive" : undefined}
          onClick={() => void submit()}
          disabled={invalid || pending || confirmDisabled}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { TriangleAlert } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { useDismiss } from "@/components/use-dismiss";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";

function useResendVerification() {
  const toast = useToast();
  return useMutation(AuthService.method.resendVerificationEmail, {
    onSuccess: () => toast.success("Đã gửi lại thư xác minh"),
    onError: (e) => toast.error(errorMessage(e)),
  });
}

export function VerifyBanner() {
  const resend = useResendVerification();
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-b border-primary/40 bg-primary/10 px-4 py-2 text-sm">
      <span>Email chưa xác minh — kiểm tra hộp thư để xác minh địa chỉ email.</span>
      <Button
        size="sm"
        variant="outline"
        disabled={resend.isPending}
        onClick={() => resend.mutate({})}
      >
        Gửi lại
      </Button>
    </div>
  );
}

/**
 * The lobby dock's version of the banner: a warning button that opens a popover (upwards, above
 * the dock) with the same message and "Gửi lại" action.
 */
export function VerifyNotice() {
  const resend = useResendVerification();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef);
  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="ghost"
        size="icon"
        className="text-primary"
        aria-label="Email chưa xác minh"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title="Email chưa xác minh"
        onClick={() => setOpen((v) => !v)}
      >
        <TriangleAlert size={18} />
      </Button>
      {open && (
        <div
          id={popoverId}
          role="group"
          aria-label="Xác minh email"
          className="absolute bottom-full right-0 z-30 mb-2 w-64 space-y-2 rounded-lg border border-primary/40 bg-[rgb(19_13_14/0.96)] p-3 text-sm shadow-lg backdrop-blur"
        >
          <p>Email chưa xác minh — kiểm tra hộp thư để xác minh địa chỉ email.</p>
          <Button
            size="sm"
            variant="outline"
            disabled={resend.isPending}
            onClick={() => resend.mutate({})}
          >
            Gửi lại
          </Button>
        </div>
      )}
    </div>
  );
}

import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";

export function VerifyBanner() {
  const toast = useToast();
  const resend = useMutation(AuthService.method.resendVerificationEmail, {
    onSuccess: () => toast.show("Đã gửi lại thư xác minh", "success"),
    onError: (e) => toast.show(errorMessage(e), "error"),
  });
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-b border-primary/40 bg-primary/10 px-4 py-2 text-sm">
      <span>Email chưa xác minh — xác minh để có thể khôi phục mật khẩu khi cần</span>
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

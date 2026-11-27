import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { errorMessage } from "@/lib/errors";
import { AuthShell } from "./shell";

export function VerifyEmailPage() {
  const { token } = useSearch({ strict: false }) as { token?: string };
  const queryClient = useQueryClient();
  const verify = useMutation(AuthService.method.verifyEmail, {
    onSuccess: () => queryClient.invalidateQueries(),
  });
  // StrictMode re-runs effects; remember which token was already sent.
  const sentFor = useRef<string | undefined>(undefined);
  const { mutate } = verify;
  useEffect(() => {
    if (!token || sentFor.current === token) return;
    sentFor.current = token;
    mutate({ token });
  }, [token, mutate]);

  let body;
  if (!token) {
    body = (
      <p role="alert" className="text-sm text-destructive">
        Liên kết không hợp lệ
      </p>
    );
  } else if (verify.isSuccess) {
    body = <p className="text-sm">Đã xác minh email</p>;
  } else if (verify.isError) {
    body = (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(verify.error)}
      </p>
    );
  } else {
    body = <p className="text-sm text-muted-foreground">Đang xác minh...</p>;
  }
  return (
    <AuthShell title="Xác minh email">
      {body}
      <p className="mt-4 text-sm">
        <Link to="/" className="text-primary">
          Về trang chủ
        </Link>
      </p>
    </AuthShell>
  );
}

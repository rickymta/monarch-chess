import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { Link, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { AuthShell, Field, FormError } from "./shell";

export function ResetPasswordPage() {
  const { token } = useSearch({ strict: false }) as { token?: string };
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation(AuthService.method.resetPassword);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    reset.mutate({ token: token ?? "", newPassword: password });
  };
  if (!token) {
    return (
      <AuthShell title="Đặt lại mật khẩu">
        <p role="alert" className="text-sm text-destructive">
          Liên kết không hợp lệ
        </p>
        <p className="mt-4 text-sm">
          <Link to="/quen-mat-khau" search={{}} className="text-primary">
            Yêu cầu liên kết mới
          </Link>
        </p>
      </AuthShell>
    );
  }
  if (reset.isSuccess) {
    return (
      <AuthShell title="Đặt lại mật khẩu">
        <p className="text-sm">Đã đặt lại mật khẩu.</p>
        <p className="mt-4 text-sm">
          <Link to="/dang-nhap" search={{}} className="text-primary">
            Đăng nhập
          </Link>
        </p>
      </AuthShell>
    );
  }
  const error = mismatch
    ? "Mật khẩu nhập lại không khớp"
    : reset.error && errorMessage(reset.error);
  return (
    <AuthShell title="Đặt lại mật khẩu">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Mật khẩu mới">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Nhập lại mật khẩu">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        <FormError text={error || undefined} />
        <Button type="submit" className="w-full" disabled={reset.isPending}>
          Đặt lại mật khẩu
        </Button>
      </form>
    </AuthShell>
  );
}

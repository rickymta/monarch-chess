import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, Field } from "./shell";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  // Always report the same outcome so the form never reveals which emails exist.
  const request = useMutation(AuthService.method.requestPasswordReset, {
    onSettled: () => setSent(true),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    request.mutate({ email: email.trim() });
  };
  return (
    <AuthShell title="Quên mật khẩu">
      {sent ? (
        <p className="text-sm">Nếu email tồn tại, bạn sẽ nhận được thư hướng dẫn</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="Email">
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" disabled={request.isPending}>
            Gửi hướng dẫn
          </Button>
        </form>
      )}
      <p className="mt-4 text-sm">
        <Link to="/dang-nhap" search={{}} className="text-primary">
          Quay lại đăng nhập
        </Link>
      </p>
    </AuthShell>
  );
}

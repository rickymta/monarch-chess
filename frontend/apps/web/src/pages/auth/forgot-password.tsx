import { Code, ConnectError } from "@connectrpc/connect";
import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { AuthShell, Field, FormError } from "./shell";

/** Failures that say nothing about the email (server busy, network down): worth showing. */
const TRANSIENT = [
  Code.Unavailable,
  Code.ResourceExhausted,
  Code.DeadlineExceeded,
  Code.Internal,
  Code.Unknown,
];
const isTransient = (err: unknown) =>
  !(err instanceof ConnectError) || TRANSIENT.includes(err.code);

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  // Success and "no such email" look the same so the form never reveals which emails exist;
  // only a request that never got a real answer is reported as an error.
  const request = useMutation(AuthService.method.requestPasswordReset, {
    onSuccess: () => setSent(true),
    onError: (err) => (isTransient(err) ? setFailure(err) : setSent(true)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFailure(undefined);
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
          <FormError text={failure ? errorMessage(failure) : undefined} />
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

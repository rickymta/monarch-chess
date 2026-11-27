import { useMutation } from "@connectrpc/connect-query";
import { AuthService } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { safeNext } from "@/lib/safe-next";
import { AuthShell, Field, FormError } from "./shell";

export function RegisterPage() {
  const { next } = useSearch({ strict: false }) as { next?: string };
  const router = useRouter();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const register = useMutation(AuthService.method.register, {
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      router.history.push(safeNext(next));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    register.mutate({ displayName: displayName.trim(), email: email.trim(), password });
  };
  return (
    <AuthShell title="Đăng ký">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Tên hiển thị">
          <Input
            autoComplete="nickname"
            required
            maxLength={64}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </Field>
        <Field label="Email">
          <Input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Mật khẩu">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <p className="-mt-2 text-xs text-muted-foreground">Mật khẩu tối thiểu 8 ký tự</p>
        <FormError text={register.error ? errorMessage(register.error) : undefined} />
        <Button type="submit" className="w-full" disabled={register.isPending}>
          Đăng ký
        </Button>
      </form>
      <p className="mt-4 text-sm">
        Đã có tài khoản?{" "}
        <Link to="/dang-nhap" search={{ next }} className="text-primary">
          Đăng nhập
        </Link>
      </p>
    </AuthShell>
  );
}

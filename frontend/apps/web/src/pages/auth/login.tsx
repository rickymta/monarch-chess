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

export function LoginPage() {
  const { next } = useSearch({ strict: false }) as { next?: string };
  const router = useRouter();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation(AuthService.method.login, {
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      router.history.push(safeNext(next));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email: email.trim(), password });
  };
  return (
    <AuthShell title="Đăng nhập">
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
        <Field label="Mật khẩu">
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <FormError text={login.error ? errorMessage(login.error) : undefined} />
        <Button type="submit" className="w-full" disabled={login.isPending}>
          Đăng nhập
        </Button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link to="/quen-mat-khau" className="text-primary">
          Quên mật khẩu?
        </Link>
        <Link to="/dang-ky" search={{ next }} className="text-primary">
          Tạo tài khoản
        </Link>
      </div>
      <div className="mt-3 flex justify-between text-sm">
        <Link to="/xem" className="text-muted-foreground hover:text-foreground">
          Xem ván đang diễn ra
        </Link>
        <Link
          to="/bang-xep-hang"
          search={{}}
          className="text-muted-foreground hover:text-foreground"
        >
          Bảng xếp hạng
        </Link>
      </div>
    </AuthShell>
  );
}

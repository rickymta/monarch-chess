import { useRouter } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { hasRole, Role } from "@/lib/role";
import { errorMessage } from "@/lib/errors";

export function LoginPage() {
  const { me, role, login } = useAuth();
  const router = useRouter();
  // Staff who open /login while signed in have nothing to do here.
  useEffect(() => {
    if (me && hasRole(role, Role.MODERATOR)) void router.navigate({ to: "/" });
  }, [me, role, router]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      await login(email, password);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-4 font-heading text-2xl text-primary">Đăng nhập</h1>
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
          <Input
            type="email"
            autoComplete="email"
            required
            placeholder="Email"
            aria-label="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            type="password"
            autoComplete="current-password"
            required
            placeholder="Mật khẩu"
            aria-label="Mật khẩu"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={pending}>
            Đăng nhập
          </Button>
        </form>
      </Card>
    </div>
  );
}

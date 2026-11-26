import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export function LoginPage() {
  return (
    <div className="grid min-h-screen place-items-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-4 font-heading text-2xl text-primary">Đăng nhập</h1>
        {/* Placeholder form: not wired to AuthService yet. */}
        <form className="flex flex-col gap-3" onSubmit={(e) => e.preventDefault()}>
          <Input type="email" placeholder="Email" aria-label="Email" />
          <Input type="password" placeholder="Mật khẩu" aria-label="Mật khẩu" />
          <Button type="submit">Đăng nhập</Button>
        </form>
      </Card>
    </div>
  );
}

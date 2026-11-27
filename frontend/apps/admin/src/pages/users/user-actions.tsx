import { useMutation } from "@connectrpc/connect-query";
import { AdminUserService, RatingCategory, type AdminUser } from "@monarch/api";
import { useState } from "react";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { hasRole, Role } from "@/lib/role";
import { BanDialog } from "./ban-dialog";
import { isBanned } from "./ban-badge";
import { useInvalidateUsers } from "./invalidate";

const MAX_DELTA = 1_000_000;
type Action = "ban" | "unban" | "revoke" | "points" | "rating" | "verify" | "role";

const ROLE_LABEL: Record<number, string> = {
  [Role.PLAYER]: "Người chơi",
  [Role.MODERATOR]: "Kiểm duyệt viên",
  [Role.ADMIN]: "Quản trị viên",
};
const CATEGORY_LABEL: [RatingCategory, string][] = [
  [RatingCategory.BULLET, "Bullet"],
  [RatingCategory.BLITZ, "Blitz"],
  [RatingCategory.RAPID, "Rapid"],
];

/** Staff may only act on other accounts with a strictly lower role (the backend enforces it too). */
export function canActOn(actorRole: Role, actorId: string | undefined, target: AdminUser): boolean {
  const targetRole = target.user?.role ?? Role.UNSPECIFIED;
  if (!hasRole(actorRole, Role.MODERATOR) || target.user?.id === actorId) return false;
  return hasRole(actorRole, targetRole) && !hasRole(targetRole, actorRole);
}

/** Moderation buttons for one user; each opens a ReasonDialog. */
export function UserActions({ user }: { user: AdminUser }) {
  const { role, me } = useAuth();
  const toast = useToast();
  const invalidate = useInvalidateUsers();
  const [open, setOpen] = useState<Action>();
  const [delta, setDelta] = useState("");
  const [category, setCategory] = useState<RatingCategory>(RatingCategory.BLITZ);
  const [newRole, setNewRole] = useState<Role>(user.user?.role ?? Role.PLAYER);

  const unban = useMutation(AdminUserService.method.unbanUser);
  const revoke = useMutation(AdminUserService.method.revokeUserSessions);
  const adjust = useMutation(AdminUserService.method.adjustPoints);
  const reset = useMutation(AdminUserService.method.resetRating);
  const verify = useMutation(AdminUserService.method.verifyUserEmail);
  const setRole = useMutation(AdminUserService.method.setUserRole);

  if (!canActOn(role, me?.user?.id, user)) return null;
  const isAdmin = hasRole(role, Role.ADMIN);
  const userId = user.user?.id ?? "";
  const close = () => {
    setOpen(undefined);
    setDelta("");
  };
  /** Runs the mutation, then refreshes the profile and confirms with a toast. */
  const done = (text: string, run: (reason: string) => Promise<unknown>) => async (reason: string) => {
    await run(reason);
    await invalidate();
    toast.show(text, "success");
  };

  const deltaNum = /^-?\d+$/.test(delta.trim()) ? Number(delta.trim()) : NaN;
  const deltaInvalid = !(deltaNum !== 0 && Math.abs(deltaNum) <= MAX_DELTA);
  const name = user.user?.displayName ?? "";

  return (
    <div className="flex flex-wrap gap-2">
      {isBanned(user) ? (
        <Button variant="outline" onClick={() => setOpen("unban")}>
          Mở khoá
        </Button>
      ) : (
        <Button variant="destructive" onClick={() => setOpen("ban")}>
          Khoá
        </Button>
      )}
      <Button variant="outline" onClick={() => setOpen("revoke")}>
        Đăng xuất mọi phiên
      </Button>
      {isAdmin && (
        <>
          <Button variant="outline" onClick={() => setOpen("points")}>
            Cộng/trừ điểm
          </Button>
          <Button variant="outline" onClick={() => setOpen("rating")}>
            Reset Elo
          </Button>
          {!user.emailVerified && (
            <Button variant="outline" onClick={() => setOpen("verify")}>
              Xác minh email
            </Button>
          )}
          <Button variant="outline" onClick={() => setOpen("role")}>
            Đổi vai trò
          </Button>
        </>
      )}

      <BanDialog user={user} open={open === "ban"} onOpenChange={(o) => !o && close()} />
      <ReasonDialog
        open={open === "unban"}
        title={`Mở khoá ${name}`}
        confirmLabel="Mở khoá"
        requireReason
        onClose={close}
        onConfirm={done("Đã mở khoá người dùng", (reason) => unban.mutateAsync({ userId, reason }))}
      />
      <ReasonDialog
        open={open === "revoke"}
        title={`Đăng xuất mọi phiên của ${name}`}
        description="Người dùng sẽ phải đăng nhập lại trên mọi thiết bị."
        confirmLabel="Đăng xuất"
        requireReason={false}
        onClose={close}
        onConfirm={done("Đã đăng xuất mọi phiên", (reason) => revoke.mutateAsync({ userId, reason }))}
      />
      <ReasonDialog
        open={open === "points"}
        title={`Cộng/trừ điểm cho ${name}`}
        confirmLabel="Xác nhận"
        requireReason
        confirmDisabled={deltaInvalid}
        onClose={close}
        extra={
          <div>
            <Label htmlFor="points-delta">Số điểm (âm để trừ)</Label>
            <Input
              id="points-delta"
              inputMode="numeric"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              placeholder="Ví dụ 100 hoặc -50"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Khác 0, tối đa 1.000.000; số dư không được âm (hiện có {user.points.toString()}).
            </p>
          </div>
        }
        onConfirm={done("Đã cập nhật điểm", (reason) =>
          adjust.mutateAsync({ userId, delta: BigInt(deltaNum), reason }),
        )}
      />
      <ReasonDialog
        open={open === "rating"}
        title={`Reset Elo của ${name}`}
        confirmLabel="Reset Elo"
        requireReason
        onClose={close}
        extra={
          <div>
            <Label htmlFor="rating-category">Thể thức</Label>
            <Select
              id="rating-category"
              value={category}
              onChange={(e) => setCategory(Number(e.target.value) as RatingCategory)}
            >
              {CATEGORY_LABEL.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
        }
        onConfirm={done("Đã reset Elo", (reason) => reset.mutateAsync({ userId, category, reason }))}
      />
      <ReasonDialog
        open={open === "verify"}
        title={`Xác minh email của ${name}`}
        confirmLabel="Xác minh"
        requireReason={false}
        onClose={close}
        onConfirm={done("Đã xác minh email", (reason) => verify.mutateAsync({ userId, reason }))}
      />
      <ReasonDialog
        open={open === "role"}
        title={`Đổi vai trò của ${name}`}
        confirmLabel="Đổi vai trò"
        requireReason
        confirmDisabled={newRole === user.user?.role}
        onClose={close}
        extra={
          <div>
            <Label htmlFor="new-role">Vai trò mới</Label>
            <Select id="new-role" value={newRole} onChange={(e) => setNewRole(Number(e.target.value) as Role)}>
              {[Role.PLAYER, Role.MODERATOR, Role.ADMIN].map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </div>
        }
        onConfirm={done("Đã đổi vai trò", (reason) => setRole.mutateAsync({ userId, role: newRole, reason }))}
      />
    </div>
  );
}

export { ROLE_LABEL };

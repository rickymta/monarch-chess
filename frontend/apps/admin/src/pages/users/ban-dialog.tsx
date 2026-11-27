import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { useMutation } from "@connectrpc/connect-query";
import { AdminUserService, type UserSummary } from "@monarch/api";
import { useState } from "react";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useInvalidateUsers } from "./invalidate";

const HOUR = 3600 * 1000;
const DURATIONS = [
  { value: "1h", label: "1 giờ", ms: HOUR },
  { value: "24h", label: "24 giờ", ms: 24 * HOUR },
  { value: "7d", label: "7 ngày", ms: 7 * 24 * HOUR },
  { value: "30d", label: "30 ngày", ms: 30 * 24 * HOUR },
] as const;

type Props = {
  user: Pick<UserSummary, "id" | "displayName">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the ban succeeded. */
  onBanned?: () => void;
};

const VN_OFFSET_MS = 7 * HOUR;
/** datetime-local has no zone; it is read as Vietnam time, like every displayed time. */
const parseVn = (v: string) => new Date(`${v.length === 16 ? `${v}:00` : v}+07:00`);
const nowVnInput = () => new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 16);

/** Ban dialog shared by the user profile and the report queue. */
export function BanDialog({ user, open, onOpenChange, onBanned }: Props) {
  const [duration, setDuration] = useState<string>("24h");
  const [custom, setCustom] = useState("");
  const toast = useToast();
  const invalidate = useInvalidateUsers();
  const ban = useMutation(AdminUserService.method.banUser);

  const customDate = custom ? parseVn(custom) : undefined;
  const customInvalid =
    duration === "custom" &&
    (!customDate || Number.isNaN(customDate.getTime()) || customDate.getTime() <= Date.now());

  const close = () => {
    setDuration("24h");
    setCustom("");
    onOpenChange(false);
  };

  const confirm = async (reason: string) => {
    const preset = DURATIONS.find((d) => d.value === duration);
    await ban.mutateAsync({
      userId: user.id,
      reason,
      permanent: duration === "permanent",
      until:
        duration === "permanent"
          ? undefined
          : timestampFromDate(preset ? new Date(Date.now() + preset.ms) : (customDate as Date)),
    });
    await invalidate();
    toast.show("Đã khoá người dùng", "success");
    onBanned?.();
  };

  return (
    <ReasonDialog
      open={open}
      title={`Khoá ${user.displayName || "người dùng"}`}
      confirmLabel="Khoá người dùng"
      requireReason
      confirmDisabled={customInvalid}
      onClose={close}
      onConfirm={confirm}
      extra={
        <div className="space-y-3">
          <div>
            <Label htmlFor="ban-duration">Thời hạn</Label>
            <Select
              id="ban-duration"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            >
              {DURATIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
              <option value="permanent">Vĩnh viễn</option>
              <option value="custom">Tuỳ chọn ngày</option>
            </Select>
          </div>
          {duration === "custom" && (
            <div>
              <Label htmlFor="ban-until">Khoá đến (giờ Việt Nam)</Label>
              <Input
                id="ban-until"
                type="datetime-local"
                min={nowVnInput()}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
              {customInvalid && custom && (
                <p className="mt-1 text-xs text-destructive">Thời điểm phải ở tương lai</p>
              )}
            </div>
          )}
        </div>
      }
    />
  );
}

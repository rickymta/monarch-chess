import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import { createConnectQueryKey, useMutation } from "@connectrpc/connect-query";
import { AdminSettingsService, SettingSchema } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";

type Props = {
  /** Settings of this tab to send in one updateSettings call. */
  entries: Record<string, JsonValue>;
  /** First validation error; blocks saving and is announced next to the button. */
  error?: string;
};

/** Save button of a settings tab: confirms with an optional reason, then sends one updateSettings. */
export function SaveBar({ entries, error }: Props) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const toast = useToast();
  const update = useMutation(AdminSettingsService.method.updateSettings);

  const confirm = async (reason: string) => {
    await update.mutateAsync({
      settings: Object.entries(entries).map(([key, value]) =>
        create(SettingSchema, { key, value: fromJson(ValueSchema, value) }),
      ),
      reason,
    });
    await queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({
        schema: AdminSettingsService.method.getSettings,
        cardinality: undefined,
      }),
    });
    toast.show("Đã lưu cài đặt", "success");
  };

  return (
    <div className="mt-6 flex items-center gap-3">
      <Button disabled={!!error} onClick={() => setOpen(true)}>
        Lưu
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ReasonDialog
        open={open}
        title="Lưu cài đặt"
        description="Thay đổi có hiệu lực trên mọi máy chủ trong vòng vài giây."
        confirmLabel="Xác nhận lưu"
        requireReason={false}
        onClose={() => setOpen(false)}
        onConfirm={confirm}
      />
    </div>
  );
}

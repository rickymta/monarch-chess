import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { AdminSettingsService, SystemService, type GetSystemStatusResponse } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";

const MAX_TEXT = 500;

function SystemForm({ status }: { status: GetSystemStatusResponse }) {
  const [message, setMessage] = useState(status.maintenanceMessage);
  const [banner, setBanner] = useState(status.banner);
  const [confirming, setConfirming] = useState<"maintenance" | "banner">();
  const queryClient = useQueryClient();
  const toast = useToast();
  const setMaintenance = useMutation(AdminSettingsService.method.setMaintenance);
  const setBannerRpc = useMutation(AdminSettingsService.method.setBanner);

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({ schema: SystemService.method.getSystemStatus, cardinality: undefined }),
    });
  const turningOn = !status.maintenance;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardTitle>Bảo trì</CardTitle>
        <div className="mb-3 flex items-center gap-2">
          <Badge tone={status.maintenance ? "danger" : "default"}>
            {status.maintenance ? "Bảo trì đang bật" : "Bảo trì đang tắt"}
          </Badge>
        </div>
        <Label htmlFor="maintenance-message">Thông điệp bảo trì</Label>
        <Textarea
          id="maintenance-message"
          value={message}
          maxLength={MAX_TEXT}
          rows={3}
          onChange={(e) => setMessage(e.target.value)}
        />
        <p className="mb-3 text-xs text-muted-foreground">{message.length}/{MAX_TEXT}</p>
        <Button variant={turningOn ? "destructive" : "default"} onClick={() => setConfirming("maintenance")}>
          {turningOn ? "Bật bảo trì" : "Tắt bảo trì"}
        </Button>
      </Card>
      <Card>
        <CardTitle>Banner thông báo</CardTitle>
        <Label htmlFor="system-banner">Banner thông báo</Label>
        <Textarea
          id="system-banner"
          value={banner}
          maxLength={MAX_TEXT}
          rows={3}
          onChange={(e) => setBanner(e.target.value)}
        />
        <p className="mb-3 text-xs text-muted-foreground">
          {banner.length}/{MAX_TEXT}. Để trống để gỡ banner.
        </p>
        <Button disabled={banner === status.banner} onClick={() => setConfirming("banner")}>
          Lưu banner
        </Button>
      </Card>
      <ReasonDialog
        open={confirming === "maintenance"}
        title={turningOn ? "Bật chế độ bảo trì" : "Tắt chế độ bảo trì"}
        description={
          turningOn
            ? "Người chơi sẽ không thể vào ván hay mua hàng cho tới khi bạn tắt bảo trì."
            : "Hệ thống sẽ hoạt động trở lại bình thường."
        }
        confirmLabel={turningOn ? "Xác nhận bật bảo trì" : "Xác nhận tắt bảo trì"}
        requireReason={false}
        onClose={() => setConfirming(undefined)}
        onConfirm={async (reason) => {
          // Turning off sends no message so the server keeps the previous one.
          await setMaintenance.mutateAsync({ enabled: turningOn, message: turningOn ? message : "", reason });
          await refresh();
          toast.show(turningOn ? "Đã bật bảo trì" : "Đã tắt bảo trì", "success");
        }}
      />
      <ReasonDialog
        open={confirming === "banner"}
        title="Lưu banner"
        confirmLabel="Xác nhận lưu banner"
        requireReason={false}
        onClose={() => setConfirming(undefined)}
        onConfirm={async (reason) => {
          await setBannerRpc.mutateAsync({ banner, reason });
          await refresh();
          toast.show("Đã lưu banner", "success");
        }}
      />
    </div>
  );
}

/** Maintenance switch and banner, showing the live state from SystemService. */
export function SystemTab() {
  const status = useQuery(SystemService.method.getSystemStatus, {});
  if (status.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(status.error)}
      </p>
    );
  }
  if (!status.data) return <p className="text-sm text-muted-foreground">Đang tải…</p>;
  // Remount when the server state changes so the fields follow it.
  return (
    <SystemForm
      key={`${status.data.maintenance}|${status.data.maintenanceMessage}|${status.data.banner}`}
      status={status.data}
    />
  );
}

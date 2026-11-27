import { create } from "@bufbuild/protobuf";
import { useTransport } from "@connectrpc/connect-query";
import { GetSystemStatusResponseSchema, type GetSystemStatusResponse } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { queryKeys } from "@/lib/query-keys";
import { useServerEvent } from "@/realtime/realtime-provider";
import { useSystemStatus } from "./system-status";

const DISMISSED_KEY = "monarch.banner.dismissed";

function readDismissed(): string | null {
  try {
    return sessionStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function writeDismissed(banner: string) {
  try {
    sessionStorage.setItem(DISMISSED_KEY, banner);
  } catch {
    // Dismissal then only lasts until the page is left.
  }
}

const SETTINGS_LAG_MS = 6_000;

/**
 * Renders nothing; keeps the cached system status in step with `Announcement` events.
 * Only an announcement that turns maintenance or a banner on is a full snapshot. Anything
 * else (controller turning things off, or another publisher's message such as a season
 * start) is ambiguous, so the status is refetched instead of overwritten.
 */
export function SystemEvents() {
  const queryClient = useQueryClient();
  const transport = useTransport();
  const toast = useToast();
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);
  useServerEvent((ev) => {
    if (ev.payload.case !== "announcement") return;
    const { maintenance, message, banner } = ev.payload.value;
    const queryKey = queryKeys.systemStatus(transport);
    if (maintenance || banner !== "") {
      void queryClient.cancelQueries({ queryKey }).then(() =>
        queryClient.setQueryData(
          queryKey,
          create(GetSystemStatusResponseSchema, {
            maintenance,
            maintenanceMessage: message,
            banner,
          }),
        ),
      );
      return;
    }
    const cached = queryClient.getQueryData<GetSystemStatusResponse>(queryKey);
    void queryClient.invalidateQueries({ queryKey });
    // The server's settings cache can lag a few seconds behind CLI changes.
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      void queryClient.invalidateQueries({ queryKey });
    }, SETTINGS_LAG_MS);
    timers.current.add(timer);
    if (message && !cached?.maintenance && message !== cached?.maintenanceMessage) {
      toast.show(message, "info");
    }
  });
  return null;
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Maintenance alert (not dismissable) and the dismissable site banner. */
export function SystemBanner() {
  const { maintenance, maintenanceMessage, banner } = useSystemStatus();
  const [dismissed, setDismissed] = useState(readDismissed);
  return (
    <>
      {maintenance && (
        <div
          role="alert"
          className="border-b bg-destructive/15 px-4 py-2 text-center text-sm text-destructive"
        >
          <span className="font-semibold">Hệ thống đang bảo trì.</span>
          {maintenanceMessage ? ` ${sentence(maintenanceMessage)}` : ""} Ván đang chơi vẫn tiếp tục.
        </div>
      )}
      {banner && banner !== dismissed && (
        <div
          role="status"
          className="flex items-center justify-center gap-3 border-b bg-primary/10 px-4 py-2 text-sm"
        >
          <span>{banner}</span>
          <button
            type="button"
            aria-label="Ẩn thông báo"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => {
              writeDismissed(banner);
              setDismissed(banner);
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </>
  );
}

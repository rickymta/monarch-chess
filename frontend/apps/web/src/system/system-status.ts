import { useQuery } from "@connectrpc/connect-query";
import { SystemService } from "@monarch/api";

export type SystemStatus = { maintenance: boolean; maintenanceMessage: string; banner: string };

const DEFAULT_STATUS: SystemStatus = { maintenance: false, maintenanceMessage: "", banner: "" };

/** Maintenance flag and banner; all off until the server answers (or when it fails). */
export function useSystemStatus(): SystemStatus {
  const { data } = useQuery(
    SystemService.method.getSystemStatus,
    {},
    { staleTime: 30_000, refetchOnWindowFocus: true, refetchInterval: 30_000 },
  );
  if (!data) return DEFAULT_STATUS;
  return {
    maintenance: data.maintenance,
    maintenanceMessage: data.maintenanceMessage,
    banner: data.banner,
  };
}

export function useMaintenance(): boolean {
  return useSystemStatus().maintenance;
}

import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ToastProvider } from "@/components/toast";
import { RealtimeProvider } from "@/realtime/realtime-provider";
import type { createAppRouter } from "@/router";

type AppRouter = ReturnType<typeof createAppRouter>;

/** The router context owns the query client and transport, so guards and hooks share one cache. */
export function App({ router }: { router: AppRouter }) {
  const { queryClient, transport, onAuthLost } = router.options.context;
  return (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RealtimeProvider onAuthLost={onAuthLost}>
            <RouterProvider router={router} />
          </RealtimeProvider>
        </ToastProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
}

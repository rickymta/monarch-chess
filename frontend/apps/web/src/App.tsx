import type { Transport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ToastProvider } from "@/components/toast";
import type { createAppRouter } from "@/router";

type AppRouter = ReturnType<typeof createAppRouter>;

/** The router context owns the query client and transport, so guards and hooks share one cache. */
export function App({ router, transport }: { router: AppRouter; transport?: Transport }) {
  const { queryClient, transport: routerTransport } = router.options.context;
  return (
    <TransportProvider transport={transport ?? routerTransport}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
}

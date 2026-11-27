import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ToastProvider } from "@/components/toast";
import { AuthProvider } from "@/lib/auth";
import type { createAppRouter } from "@/router";

export function App({ router }: { router: ReturnType<typeof createAppRouter> }) {
  const { queryClient, transport } = router.options.context;
  return (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RouterProvider router={router} InnerWrap={AuthProvider} />
        </ToastProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
}

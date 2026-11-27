import { createMonarchTransport } from "@monarch/api";
import type { Transport } from "@connectrpc/connect";
import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, type AnyRouter } from "@tanstack/react-router";
import { useState } from "react";
import { ToastProvider } from "@/components/toast";

export function App({ router, transport }: { router: AnyRouter; transport?: Transport }) {
  const [queryClient] = useState(() => new QueryClient());
  const [defaultTransport] = useState(() => (transport ? undefined : createMonarchTransport()));
  return (
    <TransportProvider transport={transport ?? defaultTransport!}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </TransportProvider>
  );
}

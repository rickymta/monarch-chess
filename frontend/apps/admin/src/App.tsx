import { createMonarchTransport } from "@monarch/api";
import { TransportProvider } from "@connectrpc/connect-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, type AnyRouter } from "@tanstack/react-router";
import { useState } from "react";

export function App({ router }: { router: AnyRouter }) {
  const [queryClient] = useState(() => new QueryClient());
  const [transport] = useState(() => createMonarchTransport());
  return (
    <TransportProvider transport={transport}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </TransportProvider>
  );
}

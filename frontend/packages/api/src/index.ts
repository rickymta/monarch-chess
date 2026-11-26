import { createConnectTransport } from "@connectrpc/connect-web";
import type { Transport } from "@connectrpc/connect";

/** Connect transport for the Monarch API. Cookies are sent (session auth). */
export function createMonarchTransport(baseUrl?: string): Transport {
  return createConnectTransport({
    baseUrl: baseUrl ?? window.location.origin,
    fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
  });
}

export * from "./gen";

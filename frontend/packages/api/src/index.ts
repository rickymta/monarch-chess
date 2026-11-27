import { createConnectTransport } from "@connectrpc/connect-web";
import type { Interceptor, Transport } from "@connectrpc/connect";

/** Request header telling the server which session cookie to use. */
export const SCOPE_HEADER = "X-Monarch-Scope";

export type MonarchTransportOptions = {
  baseUrl?: string;
  /** "admin" sends SCOPE_HEADER so the server uses the admin session cookie. */
  scope?: "admin";
};

const scopeInterceptor =
  (scope: string): Interceptor =>
  (next) =>
  (req) => {
    req.header.set(SCOPE_HEADER, scope);
    return next(req);
  };

/** Connect transport for the Monarch API. Cookies are sent (session auth). */
export function createMonarchTransport(opts: MonarchTransportOptions | string = {}): Transport {
  const { baseUrl, scope } = typeof opts === "string" ? { baseUrl: opts, scope: undefined } : opts;
  return createConnectTransport({
    baseUrl: baseUrl ?? window.location.origin,
    fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
    interceptors: scope ? [scopeInterceptor(scope)] : [],
  });
}

export * from "./gen";

import type { Transport } from "@connectrpc/connect";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { StrictMode } from "react";
import { App } from "@/App";
import { createAppRouter } from "@/router";

/** Renders the whole app at `path` with a fake transport and in-memory history. */
export function renderApp(path: string, transport: Transport, opts: { strict?: boolean } = {}) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }), { transport });
  const app = <App router={router} />;
  return { router, ...render(opts.strict ? <StrictMode>{app}</StrictMode> : app) };
}

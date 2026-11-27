import type { Transport } from "@connectrpc/connect";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { App } from "@/App";
import { createAppRouter } from "@/router";

/** Renders the whole app at `path` with a fake transport and in-memory history. */
export function renderApp(path: string, transport: Transport) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  return { router, ...render(<App router={router} transport={transport} />) };
}

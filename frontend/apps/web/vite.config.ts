/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { catalogAssets } from "./vite-plugin-catalog-assets.ts";

const target = process.env.VITE_API_PROXY ?? "http://localhost:8080";

export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss(), catalogAssets()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    // The entry chunk is the shared runtime (React, router, query, protobuf client, chess.js);
    // three.js sits in a lazy chunk fetched only when the 3D board is first shown. Both exceed
    // Vite's 500 kB default by design, so the warning would only be noise.
    chunkSizeWarningLimit: 1000,
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      "/monarch.v1.": { target, changeOrigin: true },
      "/ws": { target, ws: true, changeOrigin: true },
    },
  },
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/setup-tests.ts"] },
});

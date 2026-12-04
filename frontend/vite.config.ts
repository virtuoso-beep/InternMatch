// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { loadEnv } from "vite";

const environment = loadEnv(process.env["NODE_ENV"] ?? "development", process.cwd(), "");

export default defineConfig({
  vite: {
    server: {
      proxy: {
        "/api": {
          target:
            process.env["LARAVEL_URL"] ?? environment["LARAVEL_URL"] ?? "http://127.0.0.1:8000",
          changeOrigin: true,
        },
      },
      // Prepare the app's code as soon as the server starts, so the first page load after a restart is as fast
      // as a reload (otherwise each of the ~240 files is prepared only when a browser first asks for it).
      warmup: {
        clientFiles: ["./src/routes/**/*.tsx", "./src/pages/*.tsx", "./src/components/im/*.tsx"],
      },
      watch: {
        // Polling is required for Vite HMR to detect file changes inside Docker on Windows.
        // Without this, inotify events from the Windows filesystem never reach the Linux container.
        usePolling: true,
        interval: 1000,
      },
    },
  },
  // Production runs the built app as a Node server behind Nginx (docker-compose.production.yml):
  // `node .output/server/index.mjs`. The package's default target is Cloudflare Workers, which this
  // deployment does not use.
  nitro: { preset: "node-server" },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});

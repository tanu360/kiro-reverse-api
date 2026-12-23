/// <reference types="vitest/config" />
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const goTarget = "http://127.0.0.1:8080";

// Go embeds ui/dist and needs this committed placeholder; emptyOutDir wipes it.
function keepDistPlaceholder(): Plugin {
  return {
    name: "kiro:keep-dist-placeholder",
    apply: "build",
    async closeBundle() {
      const outDir = path.resolve(rootDir, "dist");
      await mkdir(outDir, { recursive: true });
      await writeFile(path.join(outDir, ".keep"), "");
    },
  };
}

function redirectLegacyAdminPages(): Plugin {
  return {
    name: "kiro:redirect-legacy-admin-pages",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        const queryAt = url.indexOf("?");
        const pathname = queryAt === -1 ? url : url.slice(0, queryAt);
        const legacy =
          pathname === "/admin" ||
          (pathname.startsWith("/admin/") && !pathname.startsWith("/admin/api/"));
        if (!legacy || (req.method !== "GET" && req.method !== "HEAD")) {
          next();
          return;
        }
        // Strip leading slashes and backslashes so the redirect cannot point at another host.
        const rest = pathname.slice("/admin".length).replace(/^[/\\]+/, "");
        res.statusCode = 302;
        res.setHeader("Location", `/${rest}${queryAt === -1 ? "" : url.slice(queryAt)}`);
        res.end();
      });
    },
  };
}

function serveMockWorker(): Plugin {
  const workerPath = path.resolve(rootDir, "node_modules/msw/lib/mockServiceWorker.js");
  return {
    name: "kiro:serve-mock-worker",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        // Security: mock tokens must never reach the real backend.
        if (pathname.startsWith("/admin/api/") || pathname.startsWith("/user/api/")) {
          res.statusCode = 503;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          // Must match UNHANDLED_HEADER in src/lib/mocks/worker-recovery.ts.
          res.setHeader("X-Kiro-Mock-Unhandled", "1");
          res.end(
            JSON.stringify({
              error: "Mock worker is not handling this request. Reload the preview.",
            }),
          );
          return;
        }
        if (req.method !== "GET" || pathname !== "/mockServiceWorker.js") {
          next();
          return;
        }
        try {
          const body = await readFile(workerPath);
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/javascript");
          res.setHeader("Service-Worker-Allowed", "/");
          res.setHeader("Cache-Control", "no-store");
          res.end(body);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig(async ({ mode }) => {
  const isMock = loadEnv(mode, rootDir, "VITE_").VITE_MOCK === "1";
  const sequencer = process.env.VITEST
    ? (await import("./vitest-timings")).TimedSequencer
    : undefined;
  return {
    // Simultaneous mock and live servers must not share optimized dependencies.
    cacheDir: path.resolve(rootDir, `node_modules/.vite-${isMock ? "mock" : "live"}`),
    base: "/",
    plugins: [
      tanstackRouter({
        target: "react",
        autoCodeSplitting: true,
        routesDirectory: "src/routes",
        generatedRouteTree: "src/routeTree.gen.ts",
      }),
      react(),
      tailwindcss(),
      keepDistPlaceholder(),
      redirectLegacyAdminPages(),
      ...(isMock ? [serveMockWorker()] : []),
    ],
    resolve: {
      alias: { "@": path.resolve(rootDir, "src") },
    },
    optimizeDeps: {
      // Scan lazy routes too, or Vite reloads the page on first visit and breaks e2e runs.
      entries: ["index.html", "src/{features,components,routes}/**/*.tsx", "!src/**/*.test.tsx"],
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: isMock
        ? undefined
        : {
            // No timeouts, so the SSE stream at /admin/api/events is never cut.
            "^/admin/api/": { target: goTarget, proxyTimeout: 0, timeout: 0 },
            "^/user/api/": { target: goTarget },
            "/v1": { target: goTarget },
          },
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      css: { include: [/\.css\?raw$/] },
      restoreMocks: true,
      testTimeout: 15_000,
      sequence: sequencer ? { sequencer } : undefined,
    },
  };
});

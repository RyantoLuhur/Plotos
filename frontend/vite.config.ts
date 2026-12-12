import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const SPA_ROUTES = ["account", "world", "explore", "sharewall", "upload", "confirm", "jobs", "gaps", "roadmap", "live"];

/**
 * Emit static HTML entrypoints for every client-side route so the static
 * Vercel deployment never 404s on deep links.
 */
function spaRouteHtmlFallback(): Plugin {
  let outDir = "dist";
  return {
    name: "spa-route-html-fallback",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexHtml = resolve(outDir, "index.html");
      for (const route of SPA_ROUTES) {
        copyFileSync(indexHtml, resolve(outDir, `${route}.html`));
        const routeDir = resolve(outDir, route);
        mkdirSync(routeDir, { recursive: true });
        copyFileSync(indexHtml, resolve(routeDir, "index.html"));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), spaRouteHtmlFallback()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three")) return "three";
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler")) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    // The 3D campus lives under public/campus and resolves three through its own
    // import map. Keep the dependency scanner on the React app entry only.
    entries: ["index.html"],
  },
  server: {
    proxy: {
      // ws: true forwards the multiplayer socket upgrade too.
      "/api": { target: "http://127.0.0.1:8000", changeOrigin: true, ws: true },
    },
  },
});

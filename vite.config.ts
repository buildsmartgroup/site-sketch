// The config runs in Node. This app does not ship @types/node.
// @ts-expect-error node:child_process is available to the Vite process.
import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// GitHub Pages project site: https://buildsmartgroup.github.io/site-sketch/
const BASE = "/site-sketch/";

function appVersion(): string {
  let sha = "dev";
  try {
    sha = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    sha = "dev";
  }
  const day = new Date().toISOString().slice(0, 10);
  return `v${sha} ${day}`;
}

export default defineConfig({
  base: BASE,
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: ["favicon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"],
      manifest: {
        name: "Site Sketch",
        short_name: "Site Sketch",
        description: "Buildsmart Group site sketching for iPad. Plans are stored in millimetres.",
        id: BASE,
        start_url: BASE,
        scope: BASE,
        display: "standalone",
        orientation: "any",
        background_color: "#f3f0e8",
        theme_color: "#1e3554",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // Leave HTML out of the precache. Navigations use NetworkFirst so a new
        // deploy replaces the shell instead of Safari keeping the previous index.html.
        globPatterns: ["**/*.{js,css,svg,png,ico,webmanifest,woff2}"],
        navigateFallback: null,
        clientsClaim: true,
        skipWaiting: true,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ request }: { request: Request }) => request.mode === "navigate",
            handler: "NetworkFirst",
            options: {
              cacheName: "pages",
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 4, maxAgeSeconds: 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
  ],
});

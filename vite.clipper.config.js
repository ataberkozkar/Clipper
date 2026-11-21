import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { clipServerPlugin } from "./server/clip-api.js";

const root = path.dirname(fileURLToPath(import.meta.url));

function siteBase() {
  const raw = process.env.PAGES_BASE || "/";
  if (raw === "/") return "/";
  const trimmed = raw.replace(/^\/+|\/+$/g, "");
  return `/${trimmed}/`;
}

export default defineConfig({
  base: siteBase(),
  plugins: [clipServerPlugin()],
  build: {
    rollupOptions: {
      input: {
        main: path.join(root, "index.html"),
        "clip-sw": path.join(root, "src/clip-sw.js"),
      },
      output: {
        entryFileNames(chunk) {
          if (chunk.name === "clip-sw") return "clip-sw.js";
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});

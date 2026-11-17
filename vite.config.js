import { defineConfig } from "vite";
import { clipServerPlugin } from "./server/clip-api.js";

export default defineConfig({
  plugins: [clipServerPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});

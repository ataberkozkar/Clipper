import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const distIndex = path.join(process.cwd(), "dist", "index.html");
if (!fs.existsSync(distIndex)) {
  const prepared = spawnSync(process.execPath, ["scripts/prepare-host.mjs"], {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  if (prepared.status !== 0) {
    throw new Error("The page build did not finish.");
  }
}

/** @type {import("next").NextConfig} */
const nextConfig = {
  poweredByHeader: false,
};

export default nextConfig;

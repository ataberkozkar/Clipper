import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
const built = spawnSync(process.execPath, [viteBin, "build", "--config", "vite.clipper.config.js"], {
  cwd: root,
  stdio: "inherit",
});
if (built.status !== 0) process.exit(built.status ?? 1);

const dist = path.join(root, "dist");
const pub = path.join(root, "public");
fs.mkdirSync(pub, { recursive: true });
for (const name of fs.readdirSync(dist)) {
  if (name === "index.html") continue;
  fs.cpSync(path.join(dist, name), path.join(pub, name), { recursive: true, force: true });
}

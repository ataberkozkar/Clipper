import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createSiteMiddleware } from "./clip-api.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_ROUTE = /^\/(api|oauth|kick|clips)(\/|$)/;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
};

function publishedRoot(root) {
  if (root) return root;
  const dist = path.join(ROOT, "dist", "index.html");
  return fs.existsSync(dist) ? path.join(ROOT, "dist") : ROOT;
}

function safeFile(root, pathname) {
  if (typeof pathname !== "string" || pathname.includes("\0")) return "";
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return "";
  }
  const rel = decoded === "/" ? "" : decoded.replace(/^\/+/, "");
  if (!rel) return "";
  if (rel.split("/").some((part) => part === "" || part === "." || part === ".." || part.startsWith("."))) return "";
  const full = path.resolve(root, rel);
  const base = path.resolve(root);
  if (full !== base && !full.startsWith(`${base}${path.sep}`)) return "";
  return full;
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

async function serveStatic(root, req, res) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (APP_ROUTE.test(url.pathname)) {
    sendJson(res, 404, { ok: false, code: "not-found" });
    return;
  }
  const filePath = safeFile(root, url.pathname);
  if (filePath) {
    try {
      const stat = await fsp.stat(filePath);
      if (stat.isFile()) {
        const body = await fsp.readFile(filePath);
        res.statusCode = 200;
        res.setHeader("Content-Type", TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.end(body);
        return;
      }
    } catch {
      // Missing files fall through to the page.
    }
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Bu istek yok.\n");
    return;
  }
  try {
    const html = await fsp.readFile(path.join(root, "index.html"));
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(req.method === "HEAD" ? undefined : html);
  } catch {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Sayfa yok.\n");
  }
}

/** Node server for the published host. API routes are answered before any HTML file. */
export function createHostServer(options = {}) {
  const site = options.site ?? createSiteMiddleware({
    env: options.env,
    directory: options.directory,
    store: options.store,
  });
  const root = publishedRoot(options.root);
  const server = http.createServer((req, res) => {
    site.middleware(req, res, () => {
      serveStatic(root, req, res).catch(() => {
        if (res.writableEnded) return;
        sendJson(res, 500, { ok: false, code: "error" });
      });
    });
  });
  server.site = site;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4173;
  const host = process.env.HOST || "0.0.0.0";
  createHostServer().listen(port, host);
}

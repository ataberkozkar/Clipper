import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClipStore } from "./clip-store.js";
import { LINK_TTL_MS } from "../src/clips.js";

const CLIP_PATH = /\/clips\/([a-f0-9]{16,64})$/;

function apiPrefix(pathname) {
  if (pathname === "/api/clips") return "/";
  if (!pathname.endsWith("/api/clips")) return null;
  const prefix = pathname.slice(0, -"api/clips".length);
  return prefix.endsWith("/") ? prefix : null;
}
const BODY_LIMIT = 8 * 1024;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(Object.assign(new Error("too-large"), { code: "too-large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("bad-json"), { code: "bad-json" }));
      }
    });
    req.on("error", reject);
  });
}

function statusFor(code) {
  if (code === "denied") return 403;
  return 400;
}

export function createClipMiddleware(store) {
  return function clipMiddleware(req, res, next) {
    handle(store, req, res, next).catch(() => {
      if (res.headersSent || res.writableEnded) return;
      sendJson(res, 500, { ok: false, code: "error", message: "Klip sunucusu hata verdi." });
    });
  };
}

async function handle(store, req, res, next) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");

  const prefix = req.method === "POST" ? apiPrefix(url.pathname) : null;
  if (prefix) {
    let input;
    try {
      input = await readBody(req);
    } catch (error) {
      const tooLarge = error?.code === "too-large";
      sendJson(res, tooLarge ? 413 : 400, {
        ok: false,
        code: tooLarge ? "too-large" : "bad-json",
        message: tooLarge ? "İstek çok büyük." : "İstek okunamadı.",
      });
      return;
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      sendJson(res, 400, { ok: false, code: "bad-json", message: "İstek okunamadı." });
      return;
    }

    const created = await store.create({
      platform: input.platform,
      channel: input.channel,
      user: input.user,
      mode: input.mode,
      assignees: input.assignees,
    });
    if (!created.ok) {
      sendJson(res, statusFor(created.code), {
        ok: false,
        code: created.code,
        message: created.message,
      });
      return;
    }

    sendJson(res, 201, {
      ok: true,
      url: `${prefix}clips/${created.id}`,
      filename: created.filename,
      expiresAt: new Date(created.expiresAt).toISOString(),
    });
    return;
  }

  const match = req.method === "GET" ? url.pathname.match(CLIP_PATH) : null;
  if (match) {
    const found = await store.read(match[1]);
    if (!found) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end("Bu bağlantı çalışmıyor. Dosya yok ya da silindi.\n");
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `inline; filename="${found.record.filename}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(found.body);
    return;
  }

  next();
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let shared = null;

function siteStore() {
  if (!shared) {
    shared = createClipStore({
      directory: path.join(REPO_ROOT, "data", "clips"),
      ttlMs: LINK_TTL_MS,
    });
    shared.recover().catch(() => {});
  }
  return shared;
}

function mount(server) {
  const store = siteStore();
  server.middlewares.use(createClipMiddleware(store));
  server.httpServer?.once("close", () => {
    store.close();
    shared = null;
  });
}

/** Same-origin clip files for `vite` dev and preview. Lifetime is 30 minutes. */
export function clipServerPlugin() {
  return {
    name: "clipper-clips",
    configureServer(server) {
      mount(server);
    },
    configurePreviewServer(server) {
      mount(server);
    },
  };
}

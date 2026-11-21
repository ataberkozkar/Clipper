import path from "node:path";
import { fileURLToPath } from "node:url";
import { emptyState } from "../src/accounts.js";
import { LINK_TTL_MS } from "../src/clips.js";
import { createAuthService } from "./auth.js";
import { createAuthMiddleware, readCookie, SESSION_COOKIE } from "./auth-http.js";
import { createClipStore } from "./clip-store.js";
import { createKickListener, createKickMiddleware } from "./kick-chat.js";
import { stackKickClip } from "./montage.js";

const CLIP_PATH = /\/clips\/([a-f0-9]{16,64})$/;
const PANEL_PATH = /^(?:\/[^/]+)?\/api\/panel$/;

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
  if (code === "kick") return 401;
  if (code === "rate") return 429;
  return 400;
}

function denyClip(res) {
  res.statusCode = 401;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end("Bu dosya yalnızca oturum açmış kanal sahibine açık.\n");
}

export function createClipMiddleware(store, options = {}) {
  const accountFor = typeof options.accountFor === "function" ? options.accountFor : () => emptyState();
  const panelFor = typeof options.panelFor === "function" ? options.panelFor : async () => null;
  return function clipMiddleware(req, res, next) {
    handle(store, accountFor, panelFor, req, res, next).catch(() => {
      if (res.headersSent || res.writableEnded) return;
      sendJson(res, 500, { ok: false, code: "error", message: "Klip sunucusu hata verdi." });
    });
  };
}

function panelOwner(value) {
  const id = value && (typeof value.ownerId === "string" || typeof value.ownerId === "number")
    ? String(value.ownerId)
    : "";
  return /^[1-9]\d{0,18}$/.test(id) ? id : "";
}

async function handle(store, accountFor, panelFor, req, res, next) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");

  if (PANEL_PATH.test(url.pathname)) {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, code: "method", message: "Bu istek yok." });
      return;
    }
    let owner = null;
    try {
      owner = await panelFor(req);
    } catch {
      owner = null;
    }
    const ownerId = panelOwner(owner);
    if (!ownerId) {
      sendJson(res, 401, { ok: false, code: "kick", message: "Önce Kick ile giriş yap." });
      return;
    }
    const videos = await store.listPanel(ownerId);
    sendJson(res, 200, { ok: true, videos });
    return;
  }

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

    const accounts = await accountFor(req);
    const linked = accounts && typeof accounts === "object" ? accounts[input.platform] : null;
    let owner = null;
    try {
      owner = await panelFor(req);
    } catch {
      owner = null;
    }
    const created = await store.create({
      platform: input.platform,
      user: input.user,
      channel: linked?.channel ?? null,
      mode: linked?.clipMode === "everyone" ? "everyone" : "assigned",
      assignees: Array.isArray(linked?.assignees) ? linked.assignees : [],
      ownerId: panelOwner(owner),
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
    let viewer = null;
    try {
      viewer = await panelFor(req);
    } catch {
      viewer = null;
    }
    const ownerId = panelOwner({ ownerId: found.record.ownerId });
    if (!ownerId || panelOwner(viewer) !== ownerId) {
      denyClip(res);
      return;
    }
    const video = found.record.video === true;
    res.statusCode = 200;
    res.setHeader("Content-Type", video ? "video/mp4" : "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `${video ? "attachment" : "inline"}; filename="${found.record.filename}"`);
    res.setHeader("Content-Length", String(found.body.length));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(found.body);
    return;
  }

  next();
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let shared = null;
let sharedSite = null;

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

/**
 * Auth, Kick webhook, panel, and clip routes. Vite dev uses this, and so does
 * the published host. Credentials come from `env` (the process environment
 * unless a caller passes its own).
 */
export function createSiteMiddleware(options = {}) {
  const store = options.store ?? (options.directory
    ? createClipStore({ directory: options.directory, ttlMs: options.ttlMs ?? LINK_TTL_MS })
    : siteStore());
  if (options.directory && !options.store) store.recover().catch(() => {});
  let listener = options.listener ?? null;
  const auth = options.auth ?? createAuthService({
    env: options.env ?? process.env,
    fetchImpl: options.fetchImpl,
    async onKickReady(info) {
      await listener?.start(info);
    },
    async onKickClear(sessionId, accessToken) {
      await listener?.stop(sessionId, accessToken);
    },
  });
  if (!listener) {
    listener = createKickListener({
      fetchImpl: options.fetchImpl,
      bearerFor: (sessionId) => auth.bearerFor(sessionId),
      accountFor: (sessionId) => auth.kickAccount(sessionId),
      clips: store,
      montage: options.montage ?? stackKickClip,
    });
  }
  const authMiddleware = createAuthMiddleware(auth);
  const kickMiddleware = createKickMiddleware(listener);
  const clipMiddleware = createClipMiddleware(store, {
    accountFor(req) {
      const session = auth.sessionFromId(readCookie(req.headers.cookie, SESSION_COOKIE));
      return auth.publicView(session).accounts;
    },
    panelFor(req) {
      const session = auth.sessionFromId(readCookie(req.headers.cookie, SESSION_COOKIE));
      const account = session ? auth.kickAccount(session.id) : null;
      return account?.userId ? { ownerId: account.userId } : null;
    },
  });

  function middleware(req, res, next) {
    authMiddleware(req, res, () => {
      kickMiddleware(req, res, () => {
        clipMiddleware(req, res, next);
      });
    });
  }

  return {
    middleware,
    store,
    auth,
    listener,
    close() {
      listener.close();
      auth.close();
      store.close();
    },
  };
}

function mount(server) {
  if (!sharedSite) sharedSite = createSiteMiddleware();
  const site = sharedSite;
  server.middlewares.use(site.middleware);
  server.httpServer?.once("close", () => {
    site.close();
    if (sharedSite === site) sharedSite = null;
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

import { decideClip, LINK_TTL_MS, CLIP_BEFORE_MS, CLIP_AFTER_MS } from "./clips.js";
import { clipExpired, clipPublicPath, renderClipFile } from "./clip-file.js";

const CACHE = "clipper-clips-v1";
const ID_PATTERN = /^[a-f0-9]{16,64}$/;
const EXPIRES = "x-clip-expires";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function textResponse(status, message) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function statusFor(code) {
  return code === "denied" ? 403 : 400;
}

function randomId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function clipIdFromPath(pathname) {
  const match = pathname.match(/\/clips\/([a-f0-9]{16,64})$/);
  return match ? match[1] : null;
}

function isClipPost(pathname) {
  return pathname === "/api/clips" || pathname.endsWith("/api/clips");
}

function scopePrefix() {
  return new URL(self.registration.scope).pathname || "/";
}

async function sweep(cache) {
  const now = Date.now();
  const keys = await cache.keys();
  await Promise.all(keys.map(async (request) => {
    const hit = await cache.match(request);
    const expiresAt = Number(hit?.headers.get(EXPIRES));
    if (clipExpired(expiresAt, now)) await cache.delete(request);
  }));
}

async function cachedClip(id) {
  const cache = await caches.open(CACHE);
  await sweep(cache);
  const request = new Request(new URL(clipPublicPath(scopePrefix(), id), self.location.origin));
  const hit = await cache.match(request);
  if (!hit) return null;
  if (clipExpired(Number(hit.headers.get(EXPIRES)), Date.now())) {
    await cache.delete(request);
    return null;
  }
  return hit;
}

async function remember(id, record, body) {
  const cache = await caches.open(CACHE);
  const request = new Request(new URL(clipPublicPath(scopePrefix(), id), self.location.origin));
  await cache.put(request, new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `inline; filename="${record.filename}"`,
      "X-Content-Type-Options": "nosniff",
      [EXPIRES]: String(record.expiresAt),
    },
  }));
}

async function staticCreate(request) {
  let input = null;
  try {
    input = await request.json();
  } catch {
    return jsonResponse(400, { ok: false, code: "bad-json", message: "İstek okunamadı." });
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return jsonResponse(400, { ok: false, code: "bad-json", message: "İstek okunamadı." });
  }
  const decision = decideClip(input);
  if (!decision.ok) {
    return jsonResponse(statusFor(decision.code), {
      ok: false,
      code: decision.code,
      message: decision.message,
    });
  }
  const id = randomId();
  if (!ID_PATTERN.test(id)) {
    return jsonResponse(500, { ok: false, code: "error", message: "Klip sunucusu hata verdi." });
  }
  const createdAt = Date.now();
  const record = {
    id,
    platform: decision.platform,
    channel: decision.channel,
    user: decision.user,
    mode: decision.mode,
    createdAt,
    expiresAt: createdAt + LINK_TTL_MS,
    ttlMs: LINK_TTL_MS,
    beforeMs: CLIP_BEFORE_MS,
    afterMs: CLIP_AFTER_MS,
    filename: `clipper-${id}.txt`,
  };
  await remember(id, record, renderClipFile(record));
  return jsonResponse(201, {
    ok: true,
    url: clipPublicPath(scopePrefix(), id),
    filename: record.filename,
    expiresAt: new Date(record.expiresAt).toISOString(),
  });
}

async function createFromNetworkOrBrowser(request) {
  try {
    const networked = await fetch(request.clone());
    const type = networked.headers.get("content-type") || "";
    if (type.includes("application/json") || type.includes("text/plain")) return networked;
  } catch {
    // GitHub Pages has no clip server. Fall through to the browser store.
  }
  return staticCreate(request);
}

async function serveClip(id, request) {
  try {
    const networked = await fetch(request);
    return networked;
  } catch {
    // No server on this host. A file kept in this browser can still open.
  }
  const cached = await cachedClip(id);
  if (cached) return cached;
  return textResponse(404, "Bu bağlantı çalışmıyor. Dosya yok ya da silindi.\n");
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.method === "POST" && isClipPost(url.pathname)) {
    event.respondWith(createFromNetworkOrBrowser(event.request));
    return;
  }
  if (event.request.method === "GET") {
    const id = clipIdFromPath(url.pathname);
    if (!id) return;
    event.respondWith(serveClip(id, event.request));
  }
});

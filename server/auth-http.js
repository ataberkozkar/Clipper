import { createAuthService } from "./auth.js";

export const SESSION_COOKIE = "clipper_sid";
const MAX_AGE = 14 * 24 * 60 * 60;
const BODY_LIMIT = 4 * 1024;
const DEV_HOST = /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const LIVE_HOST = "clipper.apps.grok.bot";
const ROUTE = /^(?:\/[^/]+)?\/api\/auth(?:\/(session|logout|account)|\/(google|kick|twitch)\/(start|callback))?$/;
const KICK_OAUTH = /^(?:\/[^/]+)?\/oauth\/kick$/;

function hostKind(host) {
  if (typeof host !== "string" || host.length > 200) return "";
  if (DEV_HOST.test(host)) return "dev";
  if (host === LIVE_HOST) return "live";
  return "";
}

/** Origin of this site. A webhook Host header is not accepted here. */
export function sameSiteOrigin(value) {
  if (typeof value !== "string" || value.length > 200) return "";
  let url;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.username || url.password || url.search || url.hash) return "";
  if (url.pathname !== "/" && url.pathname !== "") return "";
  if (url.host === LIVE_HOST) return url.protocol === "https:" ? url.origin : "";
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  if (!DEV_HOST.test(url.host)) return "";
  return url.origin;
}

export function requestOrigin(req) {
  const forwarded = typeof req.headers?.["x-forwarded-host"] === "string"
    ? req.headers["x-forwarded-host"].split(",")[0].trim()
    : "";
  if (forwarded === LIVE_HOST && req.headers?.["x-forwarded-proto"] === "https") {
    return `https://${LIVE_HOST}`;
  }
  const host = req.headers?.host;
  const kind = hostKind(host);
  if (kind === "live") return `https://${LIVE_HOST}`;
  if (kind !== "dev") return null;
  const https = req.headers["x-forwarded-proto"] === "https" || req.socket?.encrypted === true;
  return `${https ? "https" : "http"}://${host}`;
}

export function readCookie(header, name) {
  if (typeof header !== "string") return "";
  for (const part of header.split(";")) {
    const text = part.trim();
    const eq = text.indexOf("=");
    if (eq === -1) continue;
    if (text.slice(0, eq) !== name) continue;
    return text.slice(eq + 1);
  }
  return "";
}

function routeOf(pathname) {
  const match = pathname.match(ROUTE);
  if (!match) return null;
  if (match[1]) return { kind: match[1] };
  if (match[2]) return { kind: match[3], provider: match[2] };
  return { kind: "root" };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(body);
}

function redirect(res, location) {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

function cookie(id, secure) {
  const parts = [
    `${SESSION_COOKIE}=${id}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${id ? MAX_AGE : 0}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function pageLocation(origin, query) {
  const url = new URL("/", origin);
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  url.hash = "hesaplar";
  return url.toString();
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

function sameSitePost(req, origin) {
  const header = req.headers.origin;
  if (typeof header !== "string" || header === "") return true;
  return header === origin;
}

export function createAuthMiddleware(auth) {
  return function authMiddleware(req, res, next) {
    handle(auth, req, res, next).catch(() => {
      if (res.headersSent || res.writableEnded) return;
      sendJson(res, 500, { ok: false, code: "error", message: "Giriş sunucusu hata verdi." });
    });
  };
}

async function handle(auth, req, res, next) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (KICK_OAUTH.test(url.pathname)) {
    await handleKickOauth(auth, req, res, url);
    return;
  }
  const route = routeOf(url.pathname);
  if (!route) {
    next();
    return;
  }
  if (route.kind === "root") {
    sendJson(res, 404, { ok: false, code: "provider", message: "Platform yok." });
    return;
  }

  const origin = requestOrigin(req);
  if (!origin) {
    sendJson(res, 400, { ok: false, code: "origin", message: "Bu adres kullanılamaz." });
    return;
  }
  const secure = origin.startsWith("https://");
  const session = auth.sessionFromId(readCookie(req.headers.cookie, SESSION_COOKIE));

  if (route.kind === "session") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, code: "method", message: "Bu istek yok." });
      return;
    }
    sendJson(res, 200, auth.publicView(session));
    return;
  }

  if (route.kind === "start") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, code: "method", message: "Bu istek yok." });
      return;
    }
    const started = auth.begin(route.provider, session, origin);
    if (!started.ok) {
      sendJson(res, started.status, { ok: false, code: started.code, message: started.message });
      return;
    }
    redirect(res, started.redirect);
    return;
  }

  if (route.kind === "callback") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, code: "method", message: "Bu istek yok." });
      return;
    }
    const finished = await auth.finish(route.provider, url.searchParams, session, origin);
    if (!finished.ok) {
      redirect(res, pageLocation(origin, { auth_error: finished.code || "exchange" }));
      return;
    }
    res.setHeader("Set-Cookie", cookie(finished.session.id, secure));
    redirect(res, pageLocation(origin, { auth_linked: finished.linked }));
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, code: "method", message: "Bu istek yok." });
    return;
  }
  if (!sameSitePost(req, origin)) {
    sendJson(res, 403, { ok: false, code: "origin", message: "Bu adres kullanılamaz." });
    return;
  }

  if (route.kind === "logout") {
    await auth.logout(session);
    res.setHeader("Set-Cookie", cookie("", secure));
    sendJson(res, 200, auth.publicView(null));
    return;
  }

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    const tooLarge = error?.code === "too-large";
    sendJson(res, tooLarge ? 413 : 400, {
      ok: false,
      code: tooLarge ? "too-large" : "bad-json",
      message: tooLarge ? "İstek çok büyük." : "İstek okunamadı.",
    });
    return;
  }
  const result = await auth.mutate(session, body);
  if (!result.ok) {
    sendJson(res, result.status, { ok: false, code: result.code, message: result.message });
    return;
  }
  sendJson(res, result.status, result.view);
}

async function handleKickOauth(auth, req, res, url) {
  if (req.method !== "GET") {
    sendJson(res, 405, { ok: false, code: "method", message: "Bu istek yok." });
    return;
  }
  const origin = requestOrigin(req);
  if (!origin) {
    sendJson(res, 400, { ok: false, code: "origin", message: "Bu adres kullanılamaz." });
    return;
  }
  const secure = origin.startsWith("https://");
  const session = auth.sessionFromId(readCookie(req.headers.cookie, SESSION_COOKIE));
  const returning = url.searchParams.has("code") || url.searchParams.has("error");
  if (returning) {
    const finished = await auth.finish("kick", url.searchParams, session, origin);
    if (!finished.ok) {
      redirect(res, pageLocation(origin, { auth_error: finished.code || "exchange" }));
      return;
    }
    res.setHeader("Set-Cookie", cookie(finished.session.id, secure));
    redirect(res, pageLocation(origin, { auth_linked: finished.linked }));
    return;
  }
  const started = auth.begin("kick", session, origin);
  if (!started.ok) {
    sendJson(res, started.status, { ok: false, code: started.code, message: started.message });
    return;
  }
  redirect(res, started.redirect);
}

export function createSiteAuth(options) {
  return createAuthService(options);
}

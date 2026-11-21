import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSiteMiddleware } from "./clip-api.js";

const LIVE_ORIGIN = "https://clipper.apps.grok.bot";
const BODY_CAP = 64 * 1024;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function requestUrl(request) {
  try {
    return new URL(request.url);
  } catch {
    return new URL(request.url || "/", LIVE_ORIGIN);
  }
}

async function readLimited(request) {
  if (request.method === "GET" || request.method === "HEAD" || !request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (size <= BODY_CAP) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    chunks.push(Buffer.from(value));
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks);
}

/**
 * Run the site middleware for one Web Request and return its Web Response.
 * The published Next server calls this on each request. It does not serve the HTML shell.
 */
export async function dispatchRequest(middleware, request) {
  const url = requestUrl(request);
  const body = await readLimited(request);
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  if (!headers.host) headers.host = url.host;

  const req = new EventEmitter();
  req.method = request.method;
  req.url = `${url.pathname}${url.search}`;
  req.publicUrl = url.href;
  req.headers = headers;
  req.socket = { encrypted: url.protocol === "https:" };
  req.destroy = () => {};

  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    _headers: new Map(),
    _body: Buffer.alloc(0),
    setHeader(name, value) {
      this._headers.set(String(name).toLowerCase(), value);
    },
    getHeader(name) {
      return this._headers.get(String(name).toLowerCase());
    },
    end(chunk) {
      if (this.writableEnded) return;
      this.writableEnded = true;
      this.headersSent = true;
      if (chunk == null) this._body = Buffer.alloc(0);
      else this._body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    },
  };

  await new Promise((resolve, reject) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    const originalEnd = res.end.bind(res);
    res.end = (chunk) => {
      originalEnd(chunk);
      finish();
    };
    try {
      const maybe = middleware(req, res, () => {
        if (!res.writableEnded) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ ok: false, code: "not-found" }));
        } else {
          finish();
        }
      });
      Promise.resolve(maybe).catch(reject);
    } catch (error) {
      reject(error);
    }
    queueMicrotask(() => {
      if (body.length) req.emit("data", body);
      req.emit("end");
    });
  });

  const responseHeaders = new Headers();
  for (const [name, value] of res._headers) {
    if (value == null) continue;
    responseHeaders.set(name, String(value));
  }
  const status = res.statusCode || 200;
  const empty = status === 204 || status === 304;
  return new Response(empty ? null : res._body, { status, headers: responseHeaders });
}

const HOST_ENV_KEYS = [
  "KICK_CLIENT_ID",
  "KICK_CLIENT_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "TWITCH_CLIENT_ID",
  "TWITCH_CLIENT_SECRET",
];

const hostEnvStore = new AsyncLocalStorage();

function hostBag(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 2) return null;
  if (HOST_ENV_KEYS.some((key) => typeof value[key] === "string" && value[key].trim())) return value;
  return hostBag(value.env, depth + 1);
}

/**
 * Credentials are read when a request is handled. A value on the host's
 * request env wins; otherwise the current process environment is used.
 * The strings themselves are never copied into this module.
 */
const liveEnv = new Proxy({}, {
  get(_target, prop) {
    if (typeof prop !== "string") return undefined;
    const extra = hostEnvStore.getStore();
    if (extra && typeof extra[prop] === "string" && extra[prop].trim()) return extra[prop];
    const value = process.env[prop];
    return typeof value === "string" ? value : undefined;
  },
});

/**
 * One published-host handler. `env` is where the Kick and Google client
 * id and secret are read. Nothing in this module stores those values.
 */
export function createPublishedHandler(options = {}) {
  const site = options.site ?? createSiteMiddleware({
    env: options.env ?? liveEnv,
    store: options.store,
    directory: options.directory ?? (options.store ? undefined : path.join(ROOT, "data", "clips")),
    fetchImpl: options.fetchImpl,
    montage: options.montage,
  });
  const handle = (request) => dispatchRequest(site.middleware, request);
  handle.close = () => site.close();
  handle.site = site;
  return handle;
}

let sharedHandler = null;

export function handlePublished(request, hostContext) {
  sharedHandler ??= createPublishedHandler({ env: liveEnv });
  return hostEnvStore.run(hostBag(hostContext), () => sharedHandler(request));
}

export function closePublished() {
  sharedHandler?.close();
  sharedHandler = null;
}

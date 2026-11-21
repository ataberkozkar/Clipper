import crypto from "node:crypto";
import { normalizeName } from "../src/accounts.js";
import { CLIP_AFTER_MS, CLIP_BEFORE_MS, decideClip } from "../src/clips.js";
import { sameSiteOrigin } from "./auth-http.js";
import { createKickClip } from "./kick-clip.js";
import { stackKickClip } from "./montage.js";
import { createPeakScorer } from "./peak-score.js";

const SUBSCRIPTIONS = "https://api.kick.com/public/v1/events/subscriptions";
const CHAT = "https://api.kick.com/public/v1/chat";
const PUBLIC_KEY = "https://api.kick.com/public/v1/public-key";
const EVENT = "chat.message.sent";
const MESSAGE_ID = /^[0-9A-Za-z]{20,40}$/;
const SKEW_MS = 10 * 60 * 1000;
const BODY_LIMIT = 64 * 1024;
const SEEN_LIMIT = 2_000;
const KEY_TTL_MS = 60 * 60 * 1000;

const DENIED_TEXT = "Bu sohbette !clip yalnızca atanan kişilerde.";
const WINDOW_TEXT = `Kick klip hazır. ${CLIP_BEFORE_MS / 1000} saniye önce, ${CLIP_AFTER_MS / 1000} saniye sonra.`;
const OFFLINE_TEXT = "Kanal yayında değil, klip yok.";
const RATE_TEXT = "Kick klip sınırı. Biraz sonra tekrar dene.";
const BUSY_TEXT = "Bu kanalda bir klip zaten hazırlanıyor.";
const FAIL_TEXT = "Kick klip oluşturamadı.";
const READY_LIMIT = 100;

const DOWNLOAD_URL = /^https?:\/\/[^ ]+\/clips\/[a-f0-9]{16,64}$/;

/** Chat line for a finished Kick clip and, when the file exists, the vertical download. */
export function verticalClipMessage({ kickUrl, downloadUrl }) {
  if (typeof downloadUrl === "string" && DOWNLOAD_URL.test(downloadUrl)) {
    return `${WINDOW_TEXT} Ekran üstte, kamera altta. ${kickUrl} ${downloadUrl}`;
  }
  return `${WINDOW_TEXT} ${kickUrl}`;
}

export function isClipCommand(content) {
  if (typeof content !== "string") return false;
  return /^!clip(?:\s|$)/i.test(content.trim());
}

export function parseKickPublicKey(text) {
  if (typeof text !== "string" || text.length < 1 || text.length > 20_000) return null;
  let pem = text.trim();
  if (pem.startsWith("{")) {
    try {
      const body = JSON.parse(pem);
      const value = body?.data?.public_key || body?.public_key;
      pem = typeof value === "string" ? value.trim() : "";
    } catch {
      return null;
    }
  }
  if (!pem.includes("BEGIN PUBLIC KEY")) return null;
  try {
    return crypto.createPublicKey(pem);
  } catch {
    return null;
  }
}

export function verifyKickSignature({ publicKey, messageId, timestamp, rawBody, signature }) {
  if (!publicKey || typeof messageId !== "string" || typeof timestamp !== "string") return false;
  if (!MESSAGE_ID.test(messageId)) return false;
  if (!rawBody || !Buffer.isBuffer(rawBody)) return false;
  if (typeof signature !== "string" || !signature || signature.length > 4096) return false;
  let decoded;
  try {
    decoded = Buffer.from(signature, "base64");
  } catch {
    return false;
  }
  if (!decoded.length || decoded.toString("base64").replace(/=+$/, "") !== signature.replace(/=+$/, "")) {
    return false;
  }
  const signed = Buffer.concat([Buffer.from(`${messageId}.${timestamp}.`, "utf8"), rawBody]);
  try {
    return crypto.verify("sha256", signed, publicKey, decoded);
  } catch {
    return false;
  }
}

async function requestJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(12_000),
  });
  const text = typeof response.text === "function" ? await response.text() : "";
  let body = null;
  if (text && text.length <= 100_000) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return { ok: Boolean(response.ok), status: response.status, body };
}

/**
 * Listens to Kick chat for one OAuth-connected channel and posts Kick's own
 * clip link back, then stacks that clip and posts the file on this site.
 * The same chat is scored. The strongest burst becomes a Short on the
 * signed-in user's panel. A typed channel name never starts it. Webhook
 * signatures use Kick's public key. The live stream is not recorded.
 * The download is Kick's finished clip.
 */
export function createKickListener({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  publicKey = null,
  bearerFor,
  accountFor,
  clip = createKickClip,
  montage = stackKickClip,
  clips = null,
  delay = null,
} = {}) {
  const bySession = new Map();
  const seen = new Map();
  const ready = new Map();
  const inflight = new Set();
  const pending = new Set();
  const jobs = new Set();
  const scorers = new Map();
  const montageChannels = new Set();
  const abort = new AbortController();
  let cachedKey = null;
  let pendingKey = null;

  function remember(id) {
    if (seen.has(id)) seen.delete(id);
    seen.set(id, now());
    while (seen.size > SEEN_LIMIT) {
      const oldest = seen.keys().next().value;
      seen.delete(oldest);
      ready.delete(oldest);
    }
  }

  function hold(id, content) {
    if (ready.has(id)) ready.delete(id);
    ready.set(id, content);
    while (ready.size > READY_LIMIT) {
      const oldest = ready.keys().next().value;
      ready.delete(oldest);
    }
  }

  async function loadKey() {
    const response = await fetchImpl(PUBLIC_KEY, {
      headers: { Accept: "application/json, application/x-pem-file, */*" },
      signal: AbortSignal.timeout(12_000),
    });
    const text = typeof response.text === "function" ? await response.text() : "";
    const key = response.ok ? parseKickPublicKey(text) : null;
    cachedKey = { key, until: now() + (key ? KEY_TTL_MS : 30_000) };
    return key;
  }

  async function resolveKey() {
    if (publicKey) return typeof publicKey === "string" ? crypto.createPublicKey(publicKey) : publicKey;
    if (cachedKey && cachedKey.until > now()) return cachedKey.key;
    if (!pendingKey) {
      pendingKey = loadKey().finally(() => {
        pendingKey = null;
      });
    }
    return pendingKey;
  }

  async function subscribe(token) {
    const result = await requestJson(fetchImpl, SUBSCRIPTIONS, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        events: [{ name: EVENT, version: 1 }],
        method: "webhook",
      }),
    });
    const rows = Array.isArray(result.body?.data) ? result.body.data : [];
    const row = rows.find((item) => item?.name === EVENT) ?? null;
    if (!result.ok || !row || row.error || typeof row.subscription_id !== "string" || !row.subscription_id) {
      return { ok: false };
    }
    return { ok: true, subscriptionId: row.subscription_id };
  }

  async function unsubscribe(token, subscriptionId) {
    if (!token || !subscriptionId) return;
    const url = `${SUBSCRIPTIONS}?id=${encodeURIComponent(subscriptionId)}`;
    try {
      await requestJson(fetchImpl, url, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
    } catch {
      // The local listener is already gone. Kick drops a failing webhook on its own.
    }
  }

  async function postChat(token, content) {
    if (typeof content !== "string" || content.length < 1 || content.length > 500) return false;
    const result = await requestJson(fetchImpl, CHAT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "bot", content }),
    });
    return result.ok;
  }

  async function start(info) {
    const sessionId = typeof info?.sessionId === "string" ? info.sessionId : "";
    const account = sessionId && typeof accountFor === "function" ? accountFor(sessionId) : null;
    if (!account?.channel || !account.userId) return { ok: false, started: false, code: "disconnected" };
    const requested = normalizeName(typeof info?.channel === "string" && info.channel ? info.channel : account.channel);
    if (!requested.ok || requested.value !== account.channel) {
      return { ok: false, started: false, code: "disconnected" };
    }
    const origin = sameSiteOrigin(info?.origin);
    if (!origin) return { ok: false, started: false, code: "origin" };
    const token = typeof bearerFor === "function" ? await bearerFor(sessionId) : "";
    if (!token) return { ok: false, started: false, code: "disconnected" };
    const previous = bySession.get(sessionId);
    if (previous) {
      bySession.delete(sessionId);
      await unsubscribe(token, previous.subscriptionId);
    }
    let subscribed;
    try {
      subscribed = await subscribe(token);
    } catch {
      return { ok: false, started: false, code: "subscribe" };
    }
    if (!subscribed.ok) return { ok: false, started: false, code: "subscribe" };
    bySession.set(sessionId, {
      sessionId,
      channel: account.channel,
      userId: String(account.userId),
      subscriptionId: subscribed.subscriptionId,
      origin,
    });
    return { ok: true, started: true };
  }

  async function stop(sessionId, accessToken) {
    const row = bySession.get(sessionId);
    if (!row) return { ok: true, stopped: false };
    bySession.delete(sessionId);
    scorers.delete(sessionId);
    await unsubscribe(accessToken, row.subscriptionId);
    return { ok: true, stopped: true };
  }

  function listening(sessionId) {
    return bySession.has(sessionId);
  }

  function scorerFor(sessionId) {
    let scorer = scorers.get(sessionId);
    if (!scorer) {
      scorer = createPeakScorer({ now });
      scorers.set(sessionId, scorer);
    }
    return scorer;
  }

  function rowFor(channel, userId) {
    for (const row of bySession.values()) {
      if (row.channel === channel && row.userId === String(userId)) return row;
    }
    return null;
  }

  async function receive({ rawBody, headers }) {
    const messageId = headers.messageId || "";
    const timestamp = headers.timestamp || "";
    const fresh = Number.isFinite(Date.parse(timestamp)) && Math.abs(now() - Date.parse(timestamp)) <= SKEW_MS;
    if (!headers.signature || !fresh) return { status: 401 };
    const key = await resolveKey().catch(() => null);
    if (!key || !verifyKickSignature({
      publicKey: key,
      messageId,
      timestamp,
      rawBody,
      signature: headers.signature || "",
    })) {
      return { status: 401 };
    }
    if (headers.type !== EVENT || headers.version !== "1") return { status: 204 };
    if (seen.has(messageId) || inflight.has(messageId) || pending.has(messageId)) return { status: 204 };
    inflight.add(messageId);
    try {
      const outcome = await dispatch(rawBody, messageId);
      if (outcome.remember) remember(messageId);
      return { status: outcome.status };
    } finally {
      inflight.delete(messageId);
    }
  }

  function failureText(code) {
    if (code === "offline") return OFFLINE_TEXT;
    if (code === "rate") return RATE_TEXT;
    return FAIL_TEXT;
  }

  function claimMontage(channel) {
    if (typeof channel !== "string" || !channel || montageChannels.has(channel)) return false;
    montageChannels.add(channel);
    return true;
  }

  function startPeak(row, account, peak) {
    if (!clips || typeof clips.savePanel !== "function" || typeof montage !== "function") return;
    if (!claimMontage(account.channel)) return;
    const job = (async () => {
      try {
        const token = typeof bearerFor === "function" ? await bearerFor(row.sessionId) : "";
        if (!token) return;
        await publishPeak({
          token,
          channel: account.channel,
          ownerId: account.userId,
          score: peak.score,
        });
      } finally {
        montageChannels.delete(account.channel);
      }
    })().catch(() => {
      // The burst is already scored. Another moment can try after the cooldown.
    });
    jobs.add(job);
    job.finally(() => jobs.delete(job));
  }

  async function publishPeak({ token, channel, ownerId, score }) {
    let created;
    try {
      created = await clip({
        fetchImpl,
        accessToken: token,
        channel,
        delay: delay ?? undefined,
        signal: abort.signal,
      });
    } catch {
      return;
    }
    if (abort.signal.aborted || created?.code === "closed") return;
    if (!created?.ok || typeof created.url !== "string" || !created.url.startsWith("https://kick.com/")) return;
    try {
      const stacked = await montage({
        pageUrl: created.url,
        fetchImpl,
        signal: abort.signal,
      });
      if (!stacked?.ok || !Buffer.isBuffer(stacked.bytes)) return;
      await clips.savePanel({
        ownerId,
        channel,
        bytes: stacked.bytes,
        layout: stacked.layout,
        layoutNote: stacked.note,
        score,
      });
    } catch {
      // A failed stack is not listed on the panel.
    }
  }

  async function dispatch(rawBody, messageId) {
    let payload;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return { status: 204, remember: true };
    }
    const channel = normalizeName(typeof payload?.broadcaster?.channel_slug === "string" ? payload.broadcaster.channel_slug : "");
    if (!channel.ok) return { status: 204, remember: true };
    const row = rowFor(channel.value, payload?.broadcaster?.user_id);
    if (!row) return { status: 204, remember: true };
    const account = typeof accountFor === "function" ? accountFor(row.sessionId) : null;
    if (!account?.channel || account.channel !== row.channel || String(account.userId) !== row.userId) {
      return { status: 204, remember: true };
    }
    const peak = scorerFor(row.sessionId).note(payload);
    if (peak) startPeak(row, account, peak);
    if (!isClipCommand(payload?.content)) return { status: 204, remember: true };
    const sender = payload?.sender;
    if (sender?.is_anonymous) return { status: 204, remember: true };
    const decision = decideClip({
      platform: "kick",
      channel: account.channel,
      user: typeof sender?.username === "string" ? sender.username : "",
      mode: account.mode,
      assignees: account.assignees,
    });
    const token = typeof bearerFor === "function" ? await bearerFor(row.sessionId) : "";
    if (!decision.ok) {
      if (decision.code === "denied" && token) {
        const posted = await postChat(token, DENIED_TEXT).catch(() => false);
        if (!posted) return { status: 502, remember: false };
      }
      return { status: 204, remember: true };
    }
    if (!token) return { status: 502, remember: false };
    const held = ready.get(messageId);
    if (held) {
      const posted = await postChat(token, held).catch(() => false);
      if (!posted) return { status: 502, remember: false };
      ready.delete(messageId);
      return { status: 204, remember: true };
    }
    pending.add(messageId);
    const job = publishClip({
      token,
      channel: account.channel,
      user: decision.user,
      mode: decision.mode,
      assignees: decision.assignees,
      origin: row.origin,
      messageId,
      ownerId: account.userId,
    }).finally(() => pending.delete(messageId));
    jobs.add(job);
    job.finally(() => jobs.delete(job));
    return { status: 204, remember: false };
  }

  async function publishClip({ token, channel, user, mode, assignees, origin, messageId, ownerId }) {
    if (!claimMontage(channel)) {
      const posted = await postChat(token, BUSY_TEXT).catch(() => false);
      if (posted) remember(messageId);
      return;
    }
    try {
      let created;
      try {
        created = await clip({
          fetchImpl,
          accessToken: token,
          channel,
          delay: delay ?? undefined,
          signal: abort.signal,
        });
      } catch {
        created = { ok: false, code: "clip" };
      }
      if (abort.signal.aborted || created?.code === "closed") return;
      if (!created?.ok || typeof created.url !== "string" || !created.url.startsWith("https://kick.com/")) {
        const posted = await postChat(token, failureText(created?.code)).catch(() => false);
        if (posted) remember(messageId);
        return;
      }
      let downloadUrl = "";
      if (clips && typeof montage === "function") {
        try {
          const stacked = await montage({
            pageUrl: created.url,
            fetchImpl,
            signal: abort.signal,
          });
          if (stacked?.ok && Buffer.isBuffer(stacked.bytes)) {
            const saved = await clips.saveVideo({
              platform: "kick",
              channel,
              user,
              mode,
              assignees,
              ownerId,
              bytes: stacked.bytes,
              layout: stacked.layout,
              layoutNote: stacked.note,
            });
            if (saved?.ok) downloadUrl = `${origin}/clips/${saved.id}`;
          }
        } catch {
          downloadUrl = "";
        }
      }
      const content = verticalClipMessage({ kickUrl: created.url, downloadUrl });
      const posted = await postChat(token, content).catch(() => false);
      if (!posted) {
        hold(messageId, content);
        return;
      }
      ready.delete(messageId);
      remember(messageId);
    } finally {
      montageChannels.delete(channel);
    }
  }

  async function settled() {
    while (jobs.size) await Promise.allSettled([...jobs]);
  }

  function close() {
    abort.abort();
    bySession.clear();
    scorers.clear();
    seen.clear();
    ready.clear();
    pending.clear();
    inflight.clear();
    montageChannels.clear();
    cachedKey = null;
  }

  return { start, stop, receive, listening, close, settled };
}

function header(req, name) {
  const value = req.headers?.[name];
  return typeof value === "string" ? value.trim() : "";
}

function readRaw(req) {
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
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function createKickMiddleware(listener) {
  return function kickMiddleware(req, res, next) {
    const pathname = (req.url ?? "/").split("?")[0];
    if (req.method !== "POST" || !(pathname === "/kick/webhook" || pathname.endsWith("/kick/webhook"))) {
      next();
      return;
    }
    readRaw(req)
      .then((rawBody) => listener.receive({
        rawBody,
        headers: {
          messageId: header(req, "kick-event-message-id"),
          timestamp: header(req, "kick-event-message-timestamp"),
          signature: header(req, "kick-event-signature"),
          type: header(req, "kick-event-type"),
          version: header(req, "kick-event-version"),
        },
      }))
      .then((result) => {
        if (result.status === 204) {
          res.statusCode = 204;
          res.end();
          return;
        }
        const body = JSON.stringify({ ok: false, code: result.status === 401 ? "signature" : "error" });
        res.statusCode = result.status;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(body);
      })
      .catch((error) => {
        if (res.headersSent || res.writableEnded) return;
        const tooLarge = error?.code === "too-large";
        res.statusCode = tooLarge ? 413 : 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: false, code: tooLarge ? "too-large" : "error" }));
      });
  };
}

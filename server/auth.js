import { createHash, randomBytes } from "node:crypto";
import { NEEDS_GOOGLE, unconfiguredLabel } from "../src/auth-client.js";
import {
  addAssignee,
  connectAccount,
  disconnectAccount,
  emptyState,
  normalizeName,
  PLATFORMS,
  removeAssignee,
  sanitizeState,
  setClipMode,
} from "../src/accounts.js";

const PROVIDERS = ["google", "kick", "twitch"];

const ENV_KEYS = {
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  kick: ["KICK_CLIENT_ID", "KICK_CLIENT_SECRET"],
  twitch: ["TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET"],
};

const AUTHORIZE = {
  google: "https://accounts.google.com/o/oauth2/v2/auth",
  kick: "https://id.kick.com/oauth/authorize",
  twitch: "https://id.twitch.tv/oauth2/authorize",
};

const TOKEN = {
  google: "https://oauth2.googleapis.com/token",
  kick: "https://id.kick.com/oauth/token",
  twitch: "https://id.twitch.tv/oauth2/token",
};

const SCOPE = {
  google: "openid email profile",
  kick: "user:read channel:read chat:write events:subscribe",
  twitch: "user:read:email",
};

const PENDING_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function credentials(env, provider) {
  const keys = ENV_KEYS[provider];
  if (!keys) return null;
  const id = typeof env[keys[0]] === "string" ? env[keys[0]].trim() : "";
  const secret = typeof env[keys[1]] === "string" ? env[keys[1]].trim() : "";
  if (!id || !secret) return null;
  return { id, secret };
}

function configuredMap(env) {
  return {
    google: { configured: Boolean(credentials(env, "google")) },
    kick: { configured: Boolean(credentials(env, "kick")) },
    twitch: { configured: Boolean(credentials(env, "twitch")) },
  };
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

function queryString(pairs) {
  return pairs
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

function authorizeUrl(provider, { id, redirectUri, state, challenge }) {
  const pairs = [
    ["response_type", "code"],
    ["client_id", id],
  ];
  if (provider === "kick" && redirectUri.includes("127.0.0.1")) {
    pairs.push(["redirect", "127.0.0.1"]);
  }
  pairs.push(
    ["redirect_uri", redirectUri],
    ["scope", SCOPE[provider]],
    ["state", state],
    ["code_challenge", challenge],
    ["code_challenge_method", "S256"],
  );
  if (provider === "google") pairs.push(["prompt", "select_account"]);
  if (provider === "twitch") pairs.push(["force_verify", "true"]);
  return `${AUTHORIZE[provider]}?${queryString(pairs)}`;
}

function callbackUrl(origin, provider) {
  if (provider === "kick") return `${origin}/oauth/kick`;
  return `${origin}/api/auth/${provider}/callback`;
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max);
}

function cleanEmail(value) {
  const email = cleanText(value, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "";
  return email;
}

function firstRow(payload) {
  const data = payload?.data;
  if (Array.isArray(data)) return data[0] || null;
  if (data && typeof data === "object") return data;
  return null;
}

async function fetchJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(12_000),
  });
  const text = await response.text();
  if (text.length > 100_000) return { ok: false, body: null };
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { ok: response.ok, body };
}

async function exchangeCode(fetchImpl, provider, { id, secret, code, verifier, redirectUri }) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: id,
    client_secret: secret,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const result = await fetchJson(fetchImpl, TOKEN[provider], {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });
  const token = result.body?.access_token;
  if (!result.ok || typeof token !== "string" || token.length < 1 || token.length > 8192) return null;
  const refresh = result.body?.refresh_token;
  const expiresIn = Number(result.body?.expires_in);
  const refreshExpiresIn = Number(result.body?.refresh_expires_in);
  return {
    accessToken: token,
    refreshToken: typeof refresh === "string" && refresh.length <= 8192 ? refresh : "",
    expiresIn: Number.isFinite(expiresIn) ? expiresIn : 0,
    refreshExpiresIn: Number.isFinite(refreshExpiresIn) ? refreshExpiresIn : 0,
  };
}

async function googleProfile(fetchImpl, accessToken) {
  const result = await fetchJson(fetchImpl, "https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  const body = result.body;
  if (!result.ok || !body || typeof body.sub !== "string" || !body.sub || body.sub.length > 255) return null;
  if (body.email_verified === false) return null;
  const email = cleanEmail(body.email);
  const name = cleanText(body.name, 80) || email || "Google hesabı";
  return { sub: body.sub, email, name };
}

async function kickChannel(fetchImpl, accessToken) {
  const userResult = await fetchJson(fetchImpl, "https://api.kick.com/public/v1/users", {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!userResult.ok) return null;
  const user = firstRow(userResult.body);
  const userId = user?.user_id;
  if (typeof userId !== "number" && typeof userId !== "string") return null;
  const channelResult = await fetchJson(
    fetchImpl,
    `https://api.kick.com/public/v1/channels?broadcaster_user_id=${encodeURIComponent(String(userId))}`,
    { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } },
  );
  if (!channelResult.ok) return null;
  const rows = Array.isArray(channelResult.body?.data) ? channelResult.body.data : [];
  const row = rows.find((item) => String(item?.broadcaster_user_id) === String(userId)) ?? null;
  if (!row || typeof row.slug !== "string") return null;
  const parsed = normalizeName(row.slug);
  const id = kickUserId(userId);
  return parsed.ok && id ? { channel: parsed.value, userId: id } : null;
}

function kickUserId(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d{0,18}$/.test(value)) return value;
  return "";
}

async function twitchChannel(fetchImpl, accessToken, clientId) {
  const result = await fetchJson(fetchImpl, "https://api.twitch.tv/helix/users", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Client-Id": clientId,
      Accept: "application/json",
    },
  });
  if (!result.ok) return null;
  const login = result.body?.data?.[0]?.login;
  if (typeof login !== "string") return null;
  const parsed = normalizeName(login);
  return parsed.ok ? parsed.value : null;
}

/**
 * Kick sign-in connects the channel on its own. Google can still sign in,
 * and Twitch still waits for Google. A channel is recorded only from the
 * provider profile, never from a typed name. The Kick access token stays in
 * server memory so the chat listener can subscribe and post. It is not put
 * on the session object and not returned to the browser.
 */
export function createAuthService({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  random = randomBytes,
  onKickReady = null,
  onKickClear = null,
} = {}) {
  const sessions = new Map();
  const pending = new Map();
  const kickTokens = new Map();

  function newId() {
    return random(32).toString("hex");
  }

  function sweep() {
    const time = now();
    for (const [id, session] of sessions) {
      if (session.expiresAt <= time) {
        sessions.delete(id);
        const accessToken = dropKick(id);
        if (accessToken) Promise.resolve(onKickClear?.(id, accessToken)).catch(() => {});
      }
    }
    for (const [state, attempt] of pending) {
      if (attempt.expiresAt <= time) pending.delete(state);
    }
  }

  function expiry(seconds, fallback) {
    const value = Number(seconds);
    const span = Number.isFinite(value) && value > 0 ? value : fallback;
    return now() + span * 1000;
  }

  function dropKick(sessionId) {
    const saved = kickTokens.get(sessionId);
    if (!saved) return "";
    kickTokens.delete(sessionId);
    return saved.accessToken || "";
  }

  async function forgetKick(sessionId) {
    const accessToken = dropKick(sessionId);
    if (!accessToken) return;
    try {
      await onKickClear?.(sessionId, accessToken);
    } catch {
      // The token is already gone locally.
    }
  }

  function rememberKick(sessionId, exchanged, userId, origin) {
    kickTokens.set(sessionId, {
      accessToken: exchanged.accessToken,
      refreshToken: exchanged.refreshToken,
      accessExpiresAt: expiry(exchanged.expiresIn, 7200),
      refreshExpiresAt: expiry(exchanged.refreshExpiresIn, 2_592_000),
      userId,
      origin,
    });
  }

  async function refreshKick(saved) {
    const creds = credentials(env, "kick");
    if (!creds || !saved.refreshToken || saved.refreshExpiresAt <= now()) return null;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: creds.id,
      client_secret: creds.secret,
      refresh_token: saved.refreshToken,
    });
    let result;
    try {
      result = await fetchJson(fetchImpl, TOKEN.kick, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      });
    } catch {
      return null;
    }
    const accessToken = result.body?.access_token;
    if (!result.ok || typeof accessToken !== "string" || accessToken.length < 1 || accessToken.length > 8192) {
      return null;
    }
    const refresh = result.body?.refresh_token;
    return {
      accessToken,
      refreshToken: typeof refresh === "string" && refresh.length <= 8192 ? refresh : saved.refreshToken,
      accessExpiresAt: expiry(result.body?.expires_in, 7200),
      refreshExpiresAt: expiry(result.body?.refresh_expires_in, 2_592_000),
      userId: saved.userId,
      origin: saved.origin,
    };
  }

  function kickAccount(sessionId) {
    const session = sessionFromId(sessionId);
    const saved = kickTokens.get(sessionId);
    if (!session?.accounts?.kick?.channel || !saved?.userId) return null;
    return {
      channel: session.accounts.kick.channel,
      userId: saved.userId,
      mode: session.accounts.kick.clipMode === "everyone" ? "everyone" : "assigned",
      assignees: [...session.accounts.kick.assignees],
      origin: saved.origin,
    };
  }

  async function bearerFor(sessionId) {
    const session = sessionFromId(sessionId);
    const saved = kickTokens.get(sessionId);
    if (!session?.accounts?.kick?.channel || !saved?.accessToken) return "";
    if (saved.accessExpiresAt - now() > 60_000) return saved.accessToken;
    const next = await refreshKick(saved);
    if (!next) {
      await forgetKick(sessionId);
      return "";
    }
    kickTokens.set(sessionId, next);
    return next.accessToken;
  }

  function blankSession(id) {
    return {
      id,
      expiresAt: now() + SESSION_TTL_MS,
      google: null,
      accounts: emptyState(),
    };
  }

  function touch(session) {
    if (!session) return null;
    if (session.expiresAt <= now()) {
      sessions.delete(session.id);
      return null;
    }
    session.expiresAt = now() + SESSION_TTL_MS;
    return session;
  }

  function sessionReady(session) {
    return Boolean(session && (session.google?.sub || session.accounts?.kick?.channel));
  }

  function publicView(session) {
    const current = sessionReady(session) ? session : null;
    return {
      ok: true,
      signedIn: Boolean(current),
      google: current?.google?.sub ? { name: current.google.name, email: current.google.email } : null,
      providers: configuredMap(env),
      accounts: sanitizeState(current?.accounts),
    };
  }

  function sessionFromId(id) {
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) return null;
    return touch(sessions.get(id) ?? null);
  }

  function begin(provider, session, origin) {
    if (!PROVIDERS.includes(provider)) {
      return { ok: false, status: 404, code: "provider", message: "Platform yok." };
    }
    const creds = credentials(env, provider);
    if (!creds) {
      return {
        ok: false,
        status: 503,
        code: "unconfigured",
        message: unconfiguredLabel(provider),
      };
    }
    if (provider === "twitch" && !session?.google?.sub) {
      return { ok: false, status: 401, code: "google", message: NEEDS_GOOGLE };
    }
    sweep();
    const verifier = base64url(random(32));
    const challenge = base64url(createHash("sha256").update(verifier).digest());
    const state = base64url(random(24));
    pending.set(state, {
      provider,
      verifier,
      sessionId: session?.id ?? null,
      expiresAt: now() + PENDING_TTL_MS,
    });
    return {
      ok: true,
      redirect: authorizeUrl(provider, {
        id: creds.id,
        redirectUri: callbackUrl(origin, provider),
        state,
        challenge,
      }),
    };
  }

  async function loadProfile(provider, accessToken, clientId) {
    if (provider === "google") return googleProfile(fetchImpl, accessToken);
    if (provider === "kick") return kickChannel(fetchImpl, accessToken);
    const channel = await twitchChannel(fetchImpl, accessToken, clientId);
    return channel ? { channel } : null;
  }

  async function rotateGoogle(previous, profile) {
    const previousToken = previous ? kickTokens.get(previous.id) : null;
    if (previous) {
      kickTokens.delete(previous.id);
      sessions.delete(previous.id);
    }
    const next = blankSession(newId());
    const samePerson = Boolean(previous?.google?.sub && previous.google.sub === profile.sub);
    const inherit = Boolean(previous && (samePerson || !previous.google?.sub));
    next.google = { sub: profile.sub, email: profile.email, name: profile.name };
    next.accounts = inherit ? sanitizeState(previous.accounts) : emptyState();
    sessions.set(next.id, next);
    const keepKick = Boolean(inherit && previousToken && next.accounts.kick.channel);
    if (keepKick) kickTokens.set(next.id, previousToken);
    if (previousToken) {
      try {
        await onKickClear?.(previous.id, previousToken.accessToken);
      } catch {
        // The old session is already gone.
      }
    }
    if (keepKick) {
      try {
        await onKickReady?.({
          sessionId: next.id,
          channel: next.accounts.kick.channel,
          userId: previousToken.userId,
          origin: previousToken.origin,
        });
      } catch {
        // The channel stays connected even if the chat subscription fails.
      }
    }
    return next;
  }

  async function finish(provider, params, session, origin) {
    if (!PROVIDERS.includes(provider)) return { ok: false, code: "provider" };
    const state = params.get("state") || "";
    const attempt = pending.get(state);
    if (attempt) pending.delete(state);
    if (!attempt || attempt.provider !== provider || attempt.expiresAt <= now()) {
      return { ok: false, code: "state" };
    }
    if (params.get("error")) return { ok: false, code: "denied" };
    const creds = credentials(env, provider);
    if (!creds) return { ok: false, code: "unconfigured" };
    const code = params.get("code") || "";
    if (!code || code.length > 2048) return { ok: false, code: "exchange" };

    const sameBrowser = Boolean(session && attempt.sessionId && session.id === attempt.sessionId);
    if (provider === "twitch" && (!sameBrowser || !session?.google?.sub)) {
      return { ok: false, code: "google" };
    }
    if (provider === "kick" && attempt.sessionId && !sameBrowser) {
      return { ok: false, code: "state" };
    }

    let exchanged = null;
    try {
      exchanged = await exchangeCode(fetchImpl, provider, {
        id: creds.id,
        secret: creds.secret,
        code,
        verifier: attempt.verifier,
        redirectUri: callbackUrl(origin, provider),
      });
    } catch {
      return { ok: false, code: "exchange" };
    }
    if (!exchanged?.accessToken) return { ok: false, code: "exchange" };

    let profile = null;
    try {
      profile = await loadProfile(provider, exchanged.accessToken, creds.id);
    } catch {
      return { ok: false, code: "profile" };
    }
    if (!profile?.channel && provider !== "google") return { ok: false, code: "profile" };
    if (provider === "google" && !profile?.sub) return { ok: false, code: "profile" };

    if (provider === "google") {
      const next = await rotateGoogle(sameBrowser ? session : null, profile);
      return { ok: true, linked: "google", session: next };
    }

    let target = session;
    const freshKick = provider === "kick" && !attempt.sessionId;
    if (freshKick) {
      target = blankSession(newId());
      sessions.set(target.id, target);
    }
    if (!target) return { ok: false, code: "google" };

    const linked = connectAccount(target.accounts, provider, profile.channel);
    if (!linked.ok) {
      if (freshKick) sessions.delete(target.id);
      return { ok: false, code: "profile" };
    }
    target.accounts = linked.state;
    if (provider === "kick") {
      await forgetKick(target.id);
      rememberKick(target.id, exchanged, profile.userId, origin);
      try {
        await onKickReady?.({
          sessionId: target.id,
          channel: linked.channel,
          userId: profile.userId,
          origin,
        });
      } catch {
        // OAuth still linked the channel. Chat can be subscribed again later.
      }
    }
    return { ok: true, linked: provider, session: target };
  }

  async function logout(session) {
    if (!session) return;
    await forgetKick(session.id);
    sessions.delete(session.id);
  }

  async function mutate(session, body) {
    if (!sessionReady(session)) {
      return { ok: false, status: 401, code: "kick", message: "Önce Kick ile giriş yap." };
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, code: "bad-json", message: "İstek okunamadı." };
    }
    const platform = body.platform;
    const op = body.op;
    if (!PLATFORMS.includes(platform)) {
      return { ok: false, status: 400, code: "platform", message: "Platform yok." };
    }
    if (op === "disconnect") {
      session.accounts = disconnectAccount(session.accounts, platform);
      if (platform === "kick") await forgetKick(session.id);
      return { ok: true, status: 200, view: publicView(session) };
    }
    if (op === "add") {
      const result = addAssignee(session.accounts, platform, body.name);
      if (!result.ok) {
        return { ok: false, status: 400, code: result.code, message: result.message };
      }
      session.accounts = result.state;
      return { ok: true, status: 200, view: publicView(session) };
    }
    if (op === "remove") {
      session.accounts = removeAssignee(session.accounts, platform, body.name);
      return { ok: true, status: 200, view: publicView(session) };
    }
    if (op === "mode") {
      const result = setClipMode(session.accounts, platform, body.mode);
      if (!result.ok) {
        return { ok: false, status: 400, code: result.code, message: result.message };
      }
      session.accounts = result.state;
      return { ok: true, status: 200, view: publicView(session) };
    }
    return { ok: false, status: 400, code: "op", message: "Bu işlem yok." };
  }

  function close() {
    sessions.clear();
    pending.clear();
    kickTokens.clear();
  }

  return {
    publicView,
    sessionFromId,
    kickAccount,
    bearerFor,
    begin,
    finish,
    logout,
    mutate,
    close,
  };
}

import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { unconfiguredLabel } from "../src/auth-client.js";
import { createAuthService } from "./auth.js";
import { createAuthMiddleware, requestOrigin, sameSiteOrigin } from "./auth-http.js";

const ENV = {
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret-value",
  KICK_CLIENT_ID: "kick-client",
  KICK_CLIENT_SECRET: "kick-secret-value",
  TWITCH_CLIENT_ID: "twitch-client",
  TWITCH_CLIENT_SECRET: "twitch-secret-value",
};

const SECRET_TEXT = [
  "google-secret-value",
  "kick-secret-value",
  "twitch-secret-value",
  "google-access-token",
  "kick-access-token",
  "twitch-access-token",
  "google-refresh-token",
  "kick-refresh-token",
  "twitch-refresh-token",
];

function jsonResponse(status, body) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return text;
    },
  };
}

function assertNoSecrets(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of SECRET_TEXT) assert.equal(text.includes(secret), false);
}

function listen(middleware) {
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      if (res.writableEnded) return;
      res.statusCode = 404;
      res.end("next");
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function request(port, method, pathname, { body, cookie, origin, host } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const headers = {};
    if (payload) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    if (host) headers.Host = host;
    const req = http.request(
      { hostname: "127.0.0.1", port, path: pathname, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          const setCookie = res.headers["set-cookie"];
          resolve({
            status: res.statusCode,
            text,
            json,
            location: res.headers.location || "",
            cookie: Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [],
          });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function sessionCookie(setCookie) {
  const first = setCookie[0] || "";
  assert.match(first, /HttpOnly/);
  assert.match(first, /SameSite=Lax/);
  const pair = first.split(";")[0];
  assert.match(pair, /^clipper_sid=[a-f0-9]{64}$/);
  return pair;
}

test("unset credentials do not invent a token or a channel", async () => {
  let called = false;
  const auth = createAuthService({
    env: {
      GOOGLE_CLIENT_ID: "   ",
      GOOGLE_CLIENT_SECRET: "google-secret-value",
      KICK_CLIENT_ID: "only-the-id",
      TWITCH_CLIENT_SECRET: "twitch-secret-value",
    },
    fetchImpl: async () => {
      called = true;
      throw new Error("provider was contacted");
    },
  });
  const server = await listen(createAuthMiddleware(auth));
  const port = server.address().port;
  try {
    const session = await request(port, "GET", "/api/auth/session");
    assert.equal(session.status, 200);
    assert.equal(session.json.signedIn, false);
    assert.equal(session.json.google, null);
    assert.equal(session.json.providers.google.configured, false);
    assert.equal(session.json.providers.kick.configured, false);
    assert.equal(session.json.providers.twitch.configured, false);
    assert.equal(session.json.accounts.kick.channel, null);
    assert.equal(session.json.accounts.twitch.channel, null);
    assertNoSecrets(session.json);

    for (const platform of ["google", "kick", "twitch"]) {
      const started = await request(port, "GET", `/api/auth/${platform}/start`);
      assert.equal(started.status, 503);
      assert.equal(started.location, "");
      assert.equal(started.json.ok, false);
      assert.equal(started.json.code, "unconfigured");
      assert.equal(started.json.message, unconfiguredLabel(platform));
      assert.equal(started.json.channel, undefined);
      assertNoSecrets(started.json);
    }

    const typed = await request(port, "POST", "/api/auth/account", {
      origin: `http://127.0.0.1:${port}`,
      body: { op: "connect", platform: "kick", channel: "berkanlol" },
    });
    assert.equal(typed.status, 401);
    assert.equal(typed.json.channel, undefined);
    assert.equal(called, false);

    const typedOauth = await request(port, "GET", "/oauth/kick?channel=berkanlol");
    assert.equal(typedOauth.status, 503);
    assert.equal(typedOauth.location, "");
    assert.equal(typedOauth.json.code, "unconfigured");
    assert.equal(typedOauth.json.message, unconfiguredLabel("kick"));
    assert.equal(typedOauth.json.channel, undefined);
    assertNoSecrets(typedOauth.json);
    assert.equal(called, false);

    const after = await request(port, "GET", "/api/auth/session");
    assert.equal(after.json.accounts.kick.channel, null);
    assert.equal(after.json.signedIn, false);
  } finally {
    auth.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("oauth links the profile channel and ignores a typed name", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    calls.push({
      url: target,
      body: options.body ? String(options.body) : "",
      headers: options.headers || {},
    });
    if (target.startsWith("https://oauth2.googleapis.com/token")) {
      return jsonResponse(200, {
        access_token: "google-access-token",
        refresh_token: "google-refresh-token",
      });
    }
    if (target.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) {
      return jsonResponse(200, {
        sub: "google-sub-1",
        email: "ada@example.com",
        email_verified: true,
        name: "Ada Kaya",
      });
    }
    if (target.startsWith("https://id.kick.com/oauth/token")) {
      return jsonResponse(200, {
        access_token: "kick-access-token",
        refresh_token: "kick-refresh-token",
      });
    }
    if (target.startsWith("https://api.kick.com/public/v1/users")) {
      return jsonResponse(200, {
        data: [{ user_id: 42, name: "berkanlol", email: "kick@example.com" }],
        message: "OK",
      });
    }
    if (target.startsWith("https://api.kick.com/public/v1/channels")) {
      return jsonResponse(200, {
        data: [{ broadcaster_user_id: 42, slug: "Ada_Kick" }],
        message: "OK",
      });
    }
    if (target.startsWith("https://id.twitch.tv/oauth2/token")) {
      return jsonResponse(200, { access_token: "twitch-access-token", refresh_token: "twitch-refresh-token" });
    }
    if (target.startsWith("https://api.twitch.tv/helix/users")) {
      return jsonResponse(200, { data: [{ login: "ada_yayin", display_name: "berkanlol" }] });
    }
    throw new Error(`unexpected ${target}`);
  };

  const auth = createAuthService({ env: ENV, fetchImpl });
  const server = await listen(createAuthMiddleware(auth));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  try {
    const kickEarly = await request(port, "GET", "/oauth/kick");
    assert.equal(kickEarly.status, 302);
    assert.equal(new URL(kickEarly.location).origin, "https://id.kick.com");
    assert.equal(kickEarly.location.includes("kick-secret-value"), false);
    assert.equal(kickEarly.json, null);
    assert.equal(calls.length, 0);

    const twitchEarly = await request(port, "GET", "/api/auth/twitch/start");
    assert.equal(twitchEarly.status, 401);
    assert.equal(twitchEarly.json.message, "Önce Google ile giriş yap");
    assert.equal(calls.length, 0);

    const googleStart = await request(port, "GET", "/api/auth/google/start");
    assert.equal(googleStart.status, 302);
    assert.equal(calls.length, 0);
    const googleUrl = new URL(googleStart.location);
    assert.equal(googleUrl.origin, "https://accounts.google.com");
    assert.equal(googleUrl.searchParams.get("client_id"), "google-client");
    assert.equal(googleUrl.searchParams.get("prompt"), "select_account");
    assert.equal(googleStart.location.includes("google-secret-value"), false);
    assert.equal(googleStart.location.includes("code_verifier"), false);

    const googleBack = await request(
      port,
      "GET",
      `/api/auth/google/callback?code=google-code&state=${encodeURIComponent(googleUrl.searchParams.get("state"))}&channel=berkanlol`,
    );
    assert.equal(googleBack.status, 302);
    assert.match(googleBack.location, /auth_linked=google#hesaplar$/);
    assert.equal(googleBack.location.includes("berkanlol"), false);
    assert.equal(googleBack.location.includes("google-code"), false);
    assertNoSecrets(googleBack.location);
    const cookie = sessionCookie(googleBack.cookie);

    const signedIn = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(signedIn.json.signedIn, true);
    assert.deepEqual(signedIn.json.google, { name: "Ada Kaya", email: "ada@example.com" });
    assert.equal(signedIn.json.accounts.kick.channel, null);
    assert.equal(signedIn.json.accounts.twitch.channel, null);
    assert.equal(signedIn.json.google.sub, undefined);
    assertNoSecrets(signedIn.json);

    const typed = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "connect", platform: "kick", channel: "berkanlol", access_token: "invented-token" },
    });
    assert.equal(typed.status, 400);
    assert.equal(typed.json.code, "op");
    assert.equal(typed.json.channel, undefined);
    assertNoSecrets(typed.json);

    const named = await request(port, "GET", "/oauth/kick?channel=berkanlol", { cookie });
    assert.equal(named.status, 302);
    assert.equal(named.location.includes("berkanlol"), false);
    assert.equal(named.location.includes("kick-secret-value"), false);
    const beforeKick = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(beforeKick.json.accounts.kick.channel, null);

    const kickStart = await request(port, "GET", "/oauth/kick", { cookie });
    assert.equal(kickStart.status, 302);
    const kickQuery = kickStart.location.split("?")[1];
    assert.ok(kickQuery.indexOf("redirect=") < kickQuery.indexOf("redirect_uri="));
    const kickUrl = new URL(kickStart.location);
    assert.equal(kickUrl.origin, "https://id.kick.com");
    assert.equal(kickUrl.pathname, "/oauth/authorize");
    assert.equal(kickUrl.searchParams.get("client_id"), "kick-client");
    assert.equal(kickUrl.searchParams.get("redirect_uri"), `${origin}/oauth/kick`);
    assert.equal(kickUrl.searchParams.get("scope"), "user:read channel:read chat:write events:subscribe");
    assert.equal(kickStart.location.includes("kick-secret-value"), false);

    const kickBack = await request(
      port,
      "GET",
      `/oauth/kick?code=kick-code&state=${encodeURIComponent(kickUrl.searchParams.get("state"))}&channel=berkanlol&oauth_channel=berkanlol`,
      { cookie },
    );
    assert.equal(kickBack.status, 302);
    assert.match(kickBack.location, /auth_linked=kick/);
    assert.equal(kickBack.location.includes("berkanlol"), false);
    assertNoSecrets(kickBack.location);

    const kickSession = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(kickSession.json.accounts.kick.channel, "ada_kick");
    assert.equal(kickSession.json.accounts.kick.clipMode, "assigned");
    assertNoSecrets(kickSession.json);

    const added = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "add", platform: "kick", name: "@Mod_Efe", channel: "typed_other" },
    });
    assert.equal(added.status, 200);
    assert.equal(added.json.accounts.kick.channel, "ada_kick");
    assert.deepEqual(added.json.accounts.kick.assignees, ["mod_efe"]);

    const mode = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "mode", platform: "kick", mode: "everyone", channel: "berkanlol" },
    });
    assert.equal(mode.json.accounts.kick.clipMode, "everyone");
    assert.equal(mode.json.accounts.kick.channel, "ada_kick");
    assert.deepEqual(mode.json.accounts.kick.assignees, ["mod_efe"]);

    const twitchStart = await request(port, "GET", "/api/auth/twitch/start", { cookie });
    assert.equal(twitchStart.status, 302);
    const twitchUrl = new URL(twitchStart.location);
    assert.equal(twitchUrl.origin, "https://id.twitch.tv");
    assert.equal(twitchUrl.searchParams.get("client_id"), "twitch-client");
    assert.equal(twitchUrl.searchParams.get("force_verify"), "true");
    assert.equal(twitchStart.location.includes("twitch-secret-value"), false);

    const twitchBack = await request(
      port,
      "GET",
      `/api/auth/twitch/callback?code=twitch-code&state=${encodeURIComponent(twitchUrl.searchParams.get("state"))}&channel=berkanlol`,
      { cookie },
    );
    assert.match(twitchBack.location, /auth_linked=twitch/);
    const twitchSession = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(twitchSession.json.accounts.twitch.channel, "ada_yayin");
    assert.equal(twitchSession.json.accounts.kick.channel, "ada_kick");
    assertNoSecrets(twitchSession.json);

    const twitchCall = calls.find((call) => call.url.startsWith("https://api.twitch.tv/helix/users"));
    assert.equal(twitchCall.headers["Client-Id"], "twitch-client");
    assert.equal(JSON.stringify(twitchCall.headers).includes("twitch-secret-value"), false);

    const cut = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "disconnect", platform: "kick", channel: "berkanlol" },
    });
    assert.equal(cut.json.accounts.kick.channel, null);
    assert.deepEqual(cut.json.accounts.kick.assignees, []);
    assert.equal(cut.json.accounts.kick.clipMode, "assigned");
    assert.equal(cut.json.accounts.twitch.channel, "ada_yayin");

    const loggedOut = await request(port, "POST", "/api/auth/logout", { cookie, origin });
    assert.equal(loggedOut.json.signedIn, false);
    assert.equal(loggedOut.json.accounts.twitch.channel, null);
    assert.match(loggedOut.cookie[0], /Max-Age=0/);
    const afterLogout = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(afterLogout.json.signedIn, false);
    assert.equal(afterLogout.json.accounts.kick.channel, null);
    assert.equal(afterLogout.json.accounts.twitch.channel, null);

    const tokenCalls = calls.filter((call) => call.url.endsWith("/token") || call.url.includes("/oauth/token") || call.url.includes("/oauth2/token"));
    assert.equal(tokenCalls.length, 3);
    for (const call of calls) assert.equal(call.url.includes("secret-value"), false);
    for (const call of tokenCalls) assert.equal(call.body.includes("client_secret="), true);
    const kickToken = calls.find((call) => call.url.startsWith("https://id.kick.com/oauth/token"));
    assert.equal(kickToken.body.includes("client_id=kick-client"), true);
    assert.equal(kickToken.body.includes(encodeURIComponent(`${origin}/oauth/kick`)), true);
    assert.equal(kickToken.body.includes("client_secret=kick-secret-value"), true);
    assert.equal(kickToken.body.includes("berkanlol"), false);
  } finally {
    auth.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a kick profile without a channel slug does not borrow the display name", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.startsWith("https://oauth2.googleapis.com/token")) {
      return jsonResponse(200, { access_token: "google-access-token" });
    }
    if (target.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) {
      return jsonResponse(200, { sub: "sub-1", email: "ada@example.com", email_verified: true, name: "Ada" });
    }
    if (target.startsWith("https://id.kick.com/oauth/token")) {
      return jsonResponse(200, { access_token: "kick-access-token", refresh_token: "kick-refresh-token" });
    }
    if (target.startsWith("https://api.kick.com/public/v1/users")) {
      return jsonResponse(200, { data: [{ user_id: 7, name: "berkanlol" }] });
    }
    if (target.startsWith("https://api.kick.com/public/v1/channels")) {
      return jsonResponse(200, { data: [{ broadcaster_user_id: 7, slug: "berkan-lol" }] });
    }
    throw new Error(target);
  };
  const auth = createAuthService({ env: ENV, fetchImpl });
  const origin = "http://127.0.0.1:5173";
  const googleStart = auth.begin("google", null, origin);
  const googleDone = await auth.finish(
    "google",
    new URLSearchParams({
      code: "g",
      state: new URL(googleStart.redirect).searchParams.get("state"),
      channel: "berkanlol",
    }),
    null,
    origin,
  );
  assert.equal(googleDone.ok, true);
  const kickStart = auth.begin("kick", googleDone.session, origin);
  const kickDone = await auth.finish(
    "kick",
    new URLSearchParams({
      code: "k",
      state: new URL(kickStart.redirect).searchParams.get("state"),
      channel: "berkanlol",
      oauth_channel: "berkanlol",
    }),
    googleDone.session,
    origin,
  );
  assert.equal(kickDone.ok, false);
  assert.equal(kickDone.code, "profile");
  const view = auth.publicView(googleDone.session);
  assert.equal(view.accounts.kick.channel, null);
  assert.equal(JSON.stringify(view).includes("kick-access-token"), false);
  assert.equal(JSON.stringify(view).includes("berkanlol"), false);
  assert.equal(JSON.stringify(googleDone.session).includes("kick-access-token"), false);
  auth.close();
});

test("an expired oauth state does not connect and does not call the provider", async () => {
  let called = false;
  let now = 1_000_000;
  const auth = createAuthService({
    env: ENV,
    now: () => now,
    fetchImpl: async () => {
      called = true;
      return jsonResponse(200, { access_token: "google-access-token" });
    },
  });
  const started = auth.begin("google", null, "http://127.0.0.1:5173");
  const state = new URL(started.redirect).searchParams.get("state");
  now += 11 * 60 * 1000;
  const done = await auth.finish(
    "google",
    new URLSearchParams({ code: "abc", state, channel: "berkanlol" }),
    null,
    "http://127.0.0.1:5173",
  );
  assert.equal(done.ok, false);
  assert.equal(done.code, "state");
  assert.equal(called, false);
  auth.close();
});

test("a different google account does not keep the previous channel", async () => {
  let googleSub = "sub-1";
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes("googleapis.com/token") || target.includes("id.kick.com/oauth/token")) {
      return jsonResponse(200, { access_token: "access-token-value" });
    }
    if (target.includes("userinfo")) {
      return jsonResponse(200, { sub: googleSub, email: `${googleSub}@example.com`, email_verified: true, name: "Ada" });
    }
    if (target.includes("/public/v1/users")) {
      return jsonResponse(200, { data: [{ user_id: 3, name: "berkanlol" }] });
    }
    if (target.includes("/public/v1/channels")) {
      return jsonResponse(200, { data: [{ broadcaster_user_id: 3, slug: "ada_kick" }] });
    }
    throw new Error(target);
  };
  const auth = createAuthService({ env: ENV, fetchImpl });
  const origin = "http://127.0.0.1:5173";
  const firstGoogle = auth.begin("google", null, origin);
  const firstDone = await auth.finish(
    "google",
    new URLSearchParams({ code: "g", state: new URL(firstGoogle.redirect).searchParams.get("state") }),
    null,
    origin,
  );
  const kick = auth.begin("kick", firstDone.session, origin);
  const kickDone = await auth.finish(
    "kick",
    new URLSearchParams({ code: "k", state: new URL(kick.redirect).searchParams.get("state") }),
    firstDone.session,
    origin,
  );
  assert.equal(kickDone.session.accounts.kick.channel, "ada_kick");

  googleSub = "sub-2";
  const second = auth.begin("google", kickDone.session, origin);
  const secondDone = await auth.finish(
    "google",
    new URLSearchParams({ code: "g2", state: new URL(second.redirect).searchParams.get("state") }),
    kickDone.session,
    origin,
  );
  assert.equal(secondDone.ok, true);
  assert.equal(secondDone.session.google.sub, "sub-2");
  assert.equal(secondDone.session.accounts.kick.channel, null);
  assert.equal(JSON.stringify(auth.publicView(secondDone.session)).includes("access-token-value"), false);
  auth.close();
});

test("the published host is the only extra origin", () => {
  assert.equal(requestOrigin({ headers: { host: "clipper.apps.grok.bot" } }), "https://clipper.apps.grok.bot");
  assert.equal(
    requestOrigin({
      headers: {
        host: "internal",
        "x-forwarded-host": "clipper.apps.grok.bot",
        "x-forwarded-proto": "https",
      },
    }),
    "https://clipper.apps.grok.bot",
  );
  assert.equal(requestOrigin({ headers: { host: "evil.example" } }), null);
  assert.equal(requestOrigin({ headers: { host: "clipper.apps.grok.bot:443" } }), "https://clipper.apps.grok.bot");
  assert.equal(
    requestOrigin({
      method: "GET",
      headers: { host: "internal.vercel.app" },
    }),
    "https://clipper.apps.grok.bot",
  );
  assert.equal(
    requestOrigin({
      method: "GET",
      headers: { host: "internal.vercel.app", origin: "https://evil.example" },
    }),
    null,
  );
  assert.equal(
    requestOrigin({
      headers: { host: "clipper.apps.grok.bot", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
    }),
    "https://clipper.apps.grok.bot",
  );
  assert.equal(sameSiteOrigin("https://clipper.apps.grok.bot"), "https://clipper.apps.grok.bot");
  assert.equal(sameSiteOrigin("http://clipper.apps.grok.bot"), "");
  assert.equal(sameSiteOrigin("https://evil.example"), "");
  assert.equal(sameSiteOrigin("http://127.0.0.1:5173"), "http://127.0.0.1:5173");
});

test("kick login without google connects the profile channel", async () => {
  const ready = [];
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.startsWith("https://id.kick.com/oauth/token")) {
      return jsonResponse(200, {
        access_token: "kick-access-token",
        refresh_token: "kick-refresh-token",
        expires_in: 7200,
      });
    }
    if (target.startsWith("https://api.kick.com/public/v1/users")) {
      return jsonResponse(200, { data: [{ user_id: 42, name: "berkanlol" }] });
    }
    if (target.startsWith("https://api.kick.com/public/v1/channels")) {
      return jsonResponse(200, { data: [{ broadcaster_user_id: 42, slug: "Ada_Kick" }] });
    }
    throw new Error(target);
  };
  const auth = createAuthService({
    env: ENV,
    fetchImpl,
    async onKickReady(info) {
      ready.push(info);
    },
  });
  const server = await listen(createAuthMiddleware(auth));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  try {
    const started = await request(port, "GET", "/oauth/kick?channel=berkanlol");
    assert.equal(started.status, 302);
    const kickUrl = new URL(started.location);
    assert.equal(kickUrl.searchParams.get("redirect_uri"), `${origin}/oauth/kick`);
    assert.equal(started.location.includes("berkanlol"), false);
    assert.equal(started.location.includes("kick-secret-value"), false);
    assert.equal(started.cookie.length, 0);

    const back = await request(
      port,
      "GET",
      `/oauth/kick?code=kick-code&state=${encodeURIComponent(kickUrl.searchParams.get("state"))}&channel=berkanlol&oauth_channel=berkanlol`,
    );
    assert.equal(back.status, 302);
    assert.match(back.location, /auth_linked=kick/);
    assert.equal(back.location.includes("berkanlol"), false);
    assertNoSecrets(back.location);
    const cookie = sessionCookie(back.cookie);

    const session = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(session.json.signedIn, true);
    assert.equal(session.json.google, null);
    assert.equal(session.json.accounts.kick.channel, "ada_kick");
    assert.equal(session.json.accounts.kick.clipMode, "assigned");
    assert.deepEqual(session.json.accounts.kick.assignees, []);
    assertNoSecrets(session.json);
    assert.equal(ready.length, 1);
    assert.equal(ready[0].channel, "ada_kick");
    assert.equal(ready[0].userId, "42");
    assert.equal(ready[0].origin, origin);

    const added = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "add", platform: "kick", name: "@Mod_Efe", channel: "typed_other" },
    });
    assert.equal(added.status, 200);
    assert.equal(added.json.signedIn, true);
    assert.equal(added.json.google, null);
    assert.deepEqual(added.json.accounts.kick.assignees, ["mod_efe"]);
    assert.equal(added.json.accounts.kick.channel, "ada_kick");

    const mode = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "mode", platform: "kick", mode: "everyone", channel: "berkanlol" },
    });
    assert.equal(mode.json.accounts.kick.clipMode, "everyone");
    assert.equal(mode.json.accounts.kick.channel, "ada_kick");

    const typed = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "connect", platform: "kick", channel: "berkanlol" },
    });
    assert.equal(typed.status, 400);
    assert.equal(typed.json.channel, undefined);

    const live = await request(port, "GET", "/oauth/kick", { host: "clipper.apps.grok.bot" });
    assert.equal(live.status, 302);
    assert.equal(new URL(live.location).searchParams.get("redirect_uri"), "https://clipper.apps.grok.bot/oauth/kick");
    assert.equal(live.location.includes("kick-secret-value"), false);

    const cut = await request(port, "POST", "/api/auth/account", {
      cookie,
      origin,
      body: { op: "disconnect", platform: "kick" },
    });
    assert.equal(cut.json.signedIn, false);
    assert.equal(cut.json.accounts.kick.channel, null);
  } finally {
    auth.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

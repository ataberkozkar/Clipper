import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CLIP_AFTER_MS, CLIP_BEFORE_MS, LINK_TTL_MS, PANEL_TTL_MS } from "../src/clips.js";
import { createAuthService } from "./auth.js";
import { createClipStore } from "./clip-store.js";
import { createKickListener, createKickMiddleware, isClipCommand, parseKickPublicKey } from "./kick-chat.js";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const MESSAGE_ID = "01HZ8X9K2M4N6P8Q0R2S4T6V8W";
const ENV = {
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret-value",
  KICK_CLIENT_ID: "kick-client",
  KICK_CLIENT_SECRET: "kick-secret-value",
  TWITCH_CLIENT_ID: "twitch-client",
  TWITCH_CLIENT_SECRET: "twitch-secret-value",
};

function jsonResponse(status, body) {
  const text = body == null ? "" : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return text;
    },
  };
}

function signBody(messageId, timestamp, raw) {
  const payload = Buffer.concat([
    Buffer.from(`${messageId}.${timestamp}.`, "utf8"),
    Buffer.isBuffer(raw) ? raw : Buffer.from(raw),
  ]);
  return sign("sha256", payload, privateKey).toString("base64");
}

function eventBody({ user, slug = "ada_kick", userId = 42, content = "!clip", emotes }) {
  const body = {
    message_id: "chat-message-1",
    broadcaster: {
      is_anonymous: false,
      user_id: userId,
      username: slug,
      channel_slug: slug,
    },
    sender: {
      is_anonymous: false,
      user_id: 99,
      username: user,
      channel_slug: user,
    },
    content,
  };
  if (emotes) body.emotes = emotes;
  return JSON.stringify(body);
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

function request(port, method, pathname, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : body;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers: {
          ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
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
          resolve({ status: res.statusCode, text, json, type: res.headers["content-type"] || "" });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("Kick's public key is accepted as JSON or PEM", () => {
  const pem = publicKey.export({ type: "spki", format: "pem" });
  assert.equal(parseKickPublicKey("not a key"), null);
  assert.ok(parseKickPublicKey(pem));
  assert.ok(parseKickPublicKey(JSON.stringify({ data: { public_key: pem }, message: "OK" })));
});

test("a signed webhook uses the public key fetched from Kick", async () => {
  const pem = publicKey.export({ type: "spki", format: "pem" });
  let fetches = 0;
  const listener = createKickListener({
    fetchImpl: async (url) => {
      fetches += 1;
      assert.equal(String(url), "https://api.kick.com/public/v1/public-key");
      return jsonResponse(200, { data: { public_key: pem }, message: "OK" });
    },
    accountFor: () => null,
    bearerFor: async () => "",
    createClip: async () => {
      throw new Error("unconnected channel created a clip");
    },
  });
  try {
    const raw = eventBody({ user: "kaya" });
    const timestamp = new Date().toISOString();
    const accepted = await listener.receive({
      rawBody: Buffer.from(raw),
      headers: {
        messageId: MESSAGE_ID,
        timestamp,
        signature: signBody(MESSAGE_ID, timestamp, raw),
        type: "chat.message.sent",
        version: "1",
      },
    });
    assert.equal(accepted.status, 204);
    const rejected = await listener.receive({
      rawBody: Buffer.from(raw),
      headers: {
        messageId: "01HZ8X9K2M4N6P8Q0R2S4T6V8X",
        timestamp,
        signature: "not-a-signature",
        type: "chat.message.sent",
        version: "1",
      },
    });
    assert.equal(rejected.status, 401);
    assert.equal(fetches, 1);
  } finally {
    listener.close();
  }
});

test("the command is only !clip", () => {
  assert.equal(isClipCommand("!clip"), true);
  assert.equal(isClipCommand("  !CLIP  "), true);
  assert.equal(isClipCommand("!clipboard"), false);
  assert.equal(isClipCommand("please !clip"), false);
});

test("the listener does not start for an unconnected or only-typed channel", async () => {
  const calls = [];
  const listener = createKickListener({
    publicKey,
    fetchImpl: async (url) => {
      calls.push(String(url));
      throw new Error("kick was contacted");
    },
    accountFor: (sessionId) => {
      if (sessionId === "connected") {
        return { channel: "ada_kick", userId: "42", mode: "everyone", assignees: [] };
      }
      return null;
    },
    bearerFor: async () => "kick-user-access",
    createClip: async () => {
      throw new Error("clip was created");
    },
  });
  try {
    const typed = await listener.start({
      sessionId: "missing",
      channel: "typed_name",
      origin: "http://127.0.0.1:5173",
    });
    assert.equal(typed.started, false);
    assert.equal(typed.code, "disconnected");

    const mismatched = await listener.start({
      sessionId: "connected",
      channel: "typed_name",
      origin: "http://127.0.0.1:5173",
    });
    assert.equal(mismatched.started, false);
    assert.equal(mismatched.code, "disconnected");
    assert.equal(listener.listening("connected"), false);
    assert.deepEqual(calls, []);

    const raw = eventBody({ user: "mod_efe" });
    const timestamp = new Date().toISOString();
    const ignored = await listener.receive({
      rawBody: Buffer.from(raw),
      headers: {
        messageId: MESSAGE_ID,
        timestamp,
        signature: signBody(MESSAGE_ID, timestamp, raw),
        type: "chat.message.sent",
        version: "1",
      },
    });
    assert.equal(ignored.status, 204);
    assert.deepEqual(calls, []);
  } finally {
    listener.close();
  }
});

test("a refused user gets no file and no link", async () => {
  const calls = [];
  let created = 0;
  const listener = createKickListener({
    publicKey,
    now: () => Date.now(),
    fetchImpl: async (url, options = {}) => {
      calls.push({
        url: String(url),
        method: options.method || "GET",
        body: options.body ? String(options.body) : "",
      });
      if (String(url).startsWith("https://api.kick.com/public/v1/events/subscriptions")) {
        return jsonResponse(200, {
          data: [{ name: "chat.message.sent", version: 1, subscription_id: "01HZ8X9K2M4N6P8Q0R2S4T6V8W", error: "" }],
        });
      }
      if (String(url).startsWith("https://api.kick.com/public/v1/chat")) {
        return jsonResponse(200, { message: "OK" });
      }
      throw new Error(`unexpected ${url}`);
    },
    accountFor: () => ({
      channel: "ada_kick",
      userId: "42",
      mode: "assigned",
      assignees: ["mod_efe"],
    }),
    bearerFor: async () => "kick-user-access",
    createClip: async () => {
      created += 1;
      throw new Error("refused user stored a clip");
    },
  });
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-refused-"));
  try {
    const started = await listener.start({
      sessionId: "s1",
      channel: "ada_kick",
      userId: "42",
      origin: "http://127.0.0.1:5173",
    });
    assert.equal(started.started, true);
    const raw = eventBody({ user: "kaya" });
    const timestamp = new Date().toISOString();
    const result = await listener.receive({
      rawBody: Buffer.from(raw),
      headers: {
        messageId: MESSAGE_ID,
        timestamp,
        signature: signBody(MESSAGE_ID, timestamp, raw),
        type: "chat.message.sent",
        version: "1",
      },
    });
    assert.equal(result.status, 204);
    assert.equal(created, 0);
    const chat = calls.filter((call) => call.url.startsWith("https://api.kick.com/public/v1/chat"));
    assert.equal(chat.length, 1);
    const content = JSON.parse(chat[0].body).content;
    assert.equal(content.includes("http"), false);
    assert.equal(content.includes("/clips/"), false);
    assert.equal(calls.some((call) => call.url.includes("livestreams")), false);
    assert.equal(calls.some((call) => call.url.includes("web.kick.com")), false);
    assert.deepEqual(await fs.readdir(directory), []);
  } finally {
    listener.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("an allowed !clip posts Kick's clip and a same-origin vertical file without downloading the stream", async () => {
  const calls = [];
  const order = [];
  const now = 1_700_000_000_000;
  const clipId = "clip_01M7NY93KEKR2FRKCAMJJE8HT5";
  const videoId = "01a1eb77-7548-7eb2-b09e-8ff7f882ce76";
  const media = "https://example.invalid/secret.m3u8";
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-kick-"));
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-tiny-"));
  const tinyPath = path.join(scratch, "tiny.mp4");
  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "color=c=black:s=16x16:d=0.2:r=10",
    "-c:v", "libx264", "-pix_fmt", "yuv420p",
    tinyPath,
  ], { stdio: "ignore" });
  const videoBytes = await fs.readFile(tinyPath);
  await fs.rm(scratch, { recursive: true, force: true });
  let failMontage = false;
  let store;
  store = createClipStore({
    directory,
    now: () => now,
    createId: () => "abc123abc123abcd",
  });
  const listener = createKickListener({
    publicKey,
    now: () => now,
    delay: async (ms) => {
      order.push(`wait:${ms}`);
    },
    fetchImpl: async (url, options = {}) => {
      const method = options.method || "GET";
      order.push(`${method} ${url}`);
      calls.push({
        url: String(url),
        method,
        body: options.body ? String(options.body) : "",
        authorization: options.headers?.Authorization || "",
      });
      const target = String(url);
      if (target.startsWith("https://api.kick.com/public/v1/events/subscriptions") && options.method === "POST") {
        return jsonResponse(200, {
          data: [{ name: "chat.message.sent", version: 1, subscription_id: "01HZ8X9K2M4N6P8Q0R2S4T6V8W", error: "" }],
        });
      }
      if (target === "https://kick.com/api/v2/channels/ada_kick/info") {
        return jsonResponse(200, {
          slug: "ada_kick",
          playback_url: media,
          livestream: { is_live: true, vod_id: videoId, session_title: "yayin" },
        });
      }
      if (target === "https://web.kick.com/api/v1/clips" && options.method === "POST") {
        return jsonResponse(200, { data: { id: clipId, source_duration: 600, preview_url: media } });
      }
      if (target === `https://web.kick.com/api/v1/clips/${clipId}/finalize` && options.method === "POST") {
        return jsonResponse(200, { data: { id: clipId, title: "yayin" } });
      }
      if (target.startsWith("https://api.kick.com/public/v1/chat")) {
        return jsonResponse(200, { message: "OK" });
      }
      throw new Error(`unexpected ${options.method || "GET"} ${target}`);
    },
    accountFor: () => ({
      channel: "ada_kick",
      userId: "42",
      mode: "assigned",
      assignees: ["mod_efe"],
    }),
    bearerFor: async () => "kick-user-access",
    clips: store,
    montage: async ({ pageUrl }) => {
      order.push("montage");
      assert.equal(pageUrl, `https://kick.com/ada_kick/clips/${clipId}`);
      if (failMontage) return { ok: false, code: "montage" };
      return { ok: true, bytes: videoBytes, layout: "detected", note: "bulundu" };
    },
  });
  const server = await listen((req, res, next) => {
    createKickMiddleware(listener)(req, res, next);
  });
  const port = server.address().port;
  try {
    const started = await listener.start({
      sessionId: "s1",
      channel: "ada_kick",
      userId: "42",
      origin: `http://127.0.0.1:${port}`,
    });
    assert.equal(started.started, true);
    const subscribe = calls.find((call) => call.url.includes("/events/subscriptions"));
    assert.equal(JSON.parse(subscribe.body).broadcaster_user_id, undefined);
    assert.equal(subscribe.body.includes("typed_name"), false);

    const raw = eventBody({ user: "Mod_Efe", slug: "Ada_Kick" });
    const timestamp = new Date(now).toISOString();
    const posted = await request(port, "POST", "/kick/webhook", {
      body: raw,
      headers: {
        Host: "evil.example",
        "Content-Type": "application/json",
        "Kick-Event-Message-Id": MESSAGE_ID,
        "Kick-Event-Message-Timestamp": timestamp,
        "Kick-Event-Signature": signBody(MESSAGE_ID, timestamp, raw),
        "Kick-Event-Type": "chat.message.sent",
        "Kick-Event-Version": "1",
      },
    });
    assert.equal(posted.status, 204);
    await listener.settled();

    const chat = calls.find((call) => call.url.startsWith("https://api.kick.com/public/v1/chat"));
    const content = JSON.parse(chat.body).content;
    assert.equal(JSON.parse(chat.body).type, "bot");
    assert.equal(chat.authorization, "Bearer kick-user-access");
    const downloadUrl = `http://127.0.0.1:${port}/clips/abc123abc123abcd`;
    assert.equal(content.includes(`https://kick.com/ada_kick/clips/${clipId}`), true);
    assert.equal(content.includes(downloadUrl), true);
    assert.match(content, /Ekran üstte, kamera altta/);
    assert.equal(content.includes("evil.example"), false);
    assert.match(content, /90 saniye önce, 90 saniye sonra/);
    assert.equal(content.includes("2,5"), false);
    assert.equal(CLIP_BEFORE_MS, 90_000);
    assert.equal(CLIP_AFTER_MS, 90_000);
    const finalize = calls.find((call) => call.url.endsWith("/finalize"));
    assert.deepEqual(JSON.parse(finalize.body), { title: "yayin", trim_duration: 180, trim_start: 420 });
    assert.equal(finalize.body.includes("300"), false);
    const waited = order.indexOf("wait:90000");
    const opened = order.findIndex((step) => step.startsWith("POST https://web.kick.com/api/v1/clips"));
    const trimmed = order.findIndex((step) => step.includes("/finalize"));
    const montageAt = order.indexOf("montage");
    const chatAt = order.findIndex((step) => step.startsWith("POST https://api.kick.com/public/v1/chat"));
    assert.equal(waited > order.findIndex((step) => step.includes("/channels/ada_kick/info")), true);
    assert.equal(waited < opened && opened < trimmed && trimmed < montageAt && montageAt < chatAt, true);
    assert.equal(calls.some((call) => call.url === media || call.url.includes("playback")), false);
    const saved = await store.read("abc123abc123abcd");
    assert.equal(saved.record.ownerId, "42");
    assert.equal(saved.record.video, true);
    assert.equal(saved.record.filename, "clipper-abc123abc123abcd.mp4");
    assert.equal(saved.body.subarray(4, 8).toString("ascii"), "ftyp");
    assert.equal(saved.record.expiresAt - saved.record.createdAt, LINK_TTL_MS);
    assert.deepEqual((await fs.readdir(directory)).sort(), ["abc123abc123abcd.json", "abc123abc123abcd.mp4"]);

    const unsigned = await request(port, "POST", "/kick/webhook", {
      body: eventBody({ user: "mod_efe" }),
      headers: {
        "Content-Type": "application/json",
        "Kick-Event-Message-Id": "01HZ8X9K2M4N6P8Q0R2S4T6V8X",
        "Kick-Event-Message-Timestamp": timestamp,
        "Kick-Event-Type": "chat.message.sent",
        "Kick-Event-Version": "1",
      },
    });
    assert.equal(unsigned.status, 401);
    assert.equal(calls.filter((call) => call.url.startsWith("https://api.kick.com/public/v1/chat")).length, 1);

    failMontage = true;
    const rawFail = eventBody({ user: "mod_efe" });
    const failId = "01HZ8X9K2M4N6P8Q0R2S4T6V8Y";
    const failed = await request(port, "POST", "/kick/webhook", {
      body: rawFail,
      headers: {
        "Content-Type": "application/json",
        "Kick-Event-Message-Id": failId,
        "Kick-Event-Message-Timestamp": timestamp,
        "Kick-Event-Signature": signBody(failId, timestamp, rawFail),
        "Kick-Event-Type": "chat.message.sent",
        "Kick-Event-Version": "1",
      },
    });
    assert.equal(failed.status, 204);
    await listener.settled();
    const chats = calls.filter((call) => call.url.startsWith("https://api.kick.com/public/v1/chat"));
    assert.equal(chats.length, 2);
    const second = JSON.parse(chats[1].body).content;
    assert.equal(second.includes(`https://kick.com/ada_kick/clips/${clipId}`), true);
    assert.equal(second.includes(downloadUrl), false);
    assert.equal(second.includes("Ekran üstte"), false);
    assert.equal((await fs.readdir(directory)).includes("abc123abc123abcd.txt"), false);
  } finally {
    await listener.settled();
    listener.close();
    store?.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("oauth starts the listener and a typed name does not", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, method: options.method || "GET", body: options.body ? String(options.body) : "" });
    if (target.startsWith("https://oauth2.googleapis.com/token")) {
      return jsonResponse(200, { access_token: "google-access-token" });
    }
    if (target.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) {
      return jsonResponse(200, { sub: "google-sub-1", email: "ada@example.com", email_verified: true, name: "Ada" });
    }
    if (target.startsWith("https://id.kick.com/oauth/token")) {
      return jsonResponse(200, { access_token: "kick-access-token", refresh_token: "kick-refresh-token", expires_in: 7200 });
    }
    if (target.startsWith("https://api.kick.com/public/v1/users")) {
      return jsonResponse(200, { data: [{ user_id: 42, name: "berkanlol" }] });
    }
    if (target.startsWith("https://api.kick.com/public/v1/channels")) {
      return jsonResponse(200, { data: [{ broadcaster_user_id: 42, slug: "Ada_Kick" }] });
    }
    if (target.startsWith("https://api.kick.com/public/v1/events/subscriptions") && options.method === "POST") {
      return jsonResponse(200, {
        data: [{ name: "chat.message.sent", version: 1, subscription_id: "01HZ8X9K2M4N6P8Q0R2S4T6V8W", error: "" }],
      });
    }
    if (options.method === "DELETE") return jsonResponse(204, null);
    throw new Error(`unexpected ${options.method || "GET"} ${target}`);
  };

  let clips = 0;
  const listener = createKickListener({
    publicKey,
    fetchImpl,
    bearerFor: (sessionId) => auth.bearerFor(sessionId),
    accountFor: (sessionId) => auth.kickAccount(sessionId),
    createClip: async () => {
      clips += 1;
      return { ok: false };
    },
  });
  const auth = createAuthService({
    env: ENV,
    fetchImpl,
    async onKickReady(info) {
      await listener.start(info);
    },
    async onKickClear(sessionId, accessToken) {
      await listener.stop(sessionId, accessToken);
    },
  });
  const origin = "http://127.0.0.1:5173";
  try {
    const googleStart = auth.begin("google", null, origin);
    const googleDone = await auth.finish(
      "google",
      new URLSearchParams({ code: "g", state: new URL(googleStart.redirect).searchParams.get("state") }),
      null,
      origin,
    );
    const typed = await auth.mutate(googleDone.session, {
      op: "connect",
      platform: "kick",
      channel: "berkanlol",
    });
    assert.equal(typed.ok, false);
    assert.equal(calls.some((call) => call.url.includes("/events/subscriptions")), false);
    assert.equal(listener.listening(googleDone.session.id), false);

    const kickStart = auth.begin("kick", googleDone.session, origin);
    const kickDone = await auth.finish(
      "kick",
      new URLSearchParams({ code: "k", state: new URL(kickStart.redirect).searchParams.get("state"), channel: "berkanlol" }),
      googleDone.session,
      origin,
    );
    assert.equal(kickDone.ok, true);
    assert.equal(kickDone.session.accounts.kick.channel, "ada_kick");
    assert.equal(listener.listening(kickDone.session.id), true);
    assert.equal(JSON.stringify(kickDone.session).includes("kick-access-token"), false);
    assert.equal(JSON.stringify(auth.publicView(kickDone.session)).includes("kick-access-token"), false);
    const subscribe = calls.filter((call) => call.url.includes("/events/subscriptions") && call.method === "POST");
    assert.equal(subscribe.length, 1);
    assert.equal(subscribe[0].body.includes("berkanlol"), false);
    assert.equal(subscribe[0].body.includes("kick-secret-value"), false);

    const cut = await auth.mutate(kickDone.session, { op: "disconnect", platform: "kick" });
    assert.equal(cut.view.accounts.kick.channel, null);
    assert.equal(listener.listening(kickDone.session.id), false);
    assert.equal(calls.some((call) => call.method === "DELETE" && call.url.includes("subscriptions")), true);

    const raw = eventBody({ user: "mod_efe" });
    const timestamp = new Date().toISOString();
    const late = await listener.receive({
      rawBody: Buffer.from(raw),
      headers: {
        messageId: MESSAGE_ID,
        timestamp,
        signature: signBody(MESSAGE_ID, timestamp, raw),
        type: "chat.message.sent",
        version: "1",
      },
    });
    assert.equal(late.status, 204);
    assert.equal(clips, 0);
  } finally {
    listener.close();
    auth.close();
  }
});

test("a chat burst saves a one-day vertical short and does not post it in chat", async () => {
  const calls = [];
  const order = [];
  let now = 1_700_000_000_000;
  const clipId = "clip_01M7NY93KEKR2FRKCAMJJE8HT5";
  const videoId = "01a1eb77-7548-7eb2-b09e-8ff7f882ce76";
  const media = "https://example.invalid/secret.m3u8";
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-peak-"));
  const video = Buffer.alloc(20);
  video.writeUInt32BE(20, 0);
  video.write("ftyp", 4, "ascii");
  video.write("isom", 8, "ascii");
  const store = createClipStore({
    directory,
    now: () => now,
    createId: () => "abc123abc123abcd",
  });
  const emotes = [{ emote_id: "37226", positions: [{ s: 0, e: 3 }, { s: 5, e: 8 }] }];
  const listener = createKickListener({
    publicKey,
    now: () => now,
    delay: async (ms) => {
      order.push(`wait:${ms}`);
    },
    fetchImpl: async (url, options = {}) => {
      const method = options.method || "GET";
      const target = String(url);
      order.push(`${method} ${target}`);
      calls.push({ url: target, method, body: options.body ? String(options.body) : "" });
      if (target.startsWith("https://api.kick.com/public/v1/events/subscriptions") && method === "POST") {
        return jsonResponse(200, {
          data: [{ name: "chat.message.sent", version: 1, subscription_id: "01HZ8X9K2M4N6P8Q0R2S4T6V8W", error: "" }],
        });
      }
      if (target === "https://kick.com/api/v2/channels/ada_kick/info") {
        return jsonResponse(200, {
          slug: "ada_kick",
          playback_url: media,
          livestream: { is_live: true, vod_id: videoId, session_title: "yayin" },
        });
      }
      if (target === "https://web.kick.com/api/v1/clips" && method === "POST") {
        return jsonResponse(200, { data: { id: clipId, source_duration: 600, preview_url: media } });
      }
      if (target === `https://web.kick.com/api/v1/clips/${clipId}/finalize` && method === "POST") {
        return jsonResponse(200, { data: { id: clipId, title: "yayin" } });
      }
      throw new Error(`unexpected ${method} ${target}`);
    },
    accountFor: () => ({
      channel: "ada_kick",
      userId: "42",
      mode: "assigned",
      assignees: ["mod_efe"],
    }),
    bearerFor: async () => "kick-user-access",
    clips: store,
    montage: async ({ pageUrl }) => {
      order.push("montage");
      assert.equal(pageUrl, `https://kick.com/ada_kick/clips/${clipId}`);
      return { ok: true, bytes: video, layout: "detected", note: "bulundu" };
    },
  });
  try {
    const started = await listener.start({
      sessionId: "s1",
      channel: "ada_kick",
      userId: "42",
      origin: "http://127.0.0.1:5173",
    });
    assert.equal(started.started, true);

    const timestamp = new Date(now).toISOString();
    for (let i = 0; i < 4; i += 1) {
      const raw = eventBody({ user: "fan_one", content: "vay be", emotes });
      const messageId = `PEAKMSG2M4N6P8Q0R2S4T6V${String(i).padStart(2, "0")}`;
      const result = await listener.receive({
        rawBody: Buffer.from(raw),
        headers: {
          messageId,
          timestamp,
          signature: signBody(messageId, timestamp, raw),
          type: "chat.message.sent",
          version: "1",
        },
      });
      assert.equal(result.status, 204);
    }
    await listener.settled();

    const typed = eventBody({ user: "fan_one", slug: "typed_name", content: "vay be", emotes });
    const typedId = "PEAKMSG2M4N6P8Q0R2S4T6V99";
    const ignored = await listener.receive({
      rawBody: Buffer.from(typed),
      headers: {
        messageId: typedId,
        timestamp,
        signature: signBody(typedId, timestamp, typed),
        type: "chat.message.sent",
        version: "1",
      },
    });
    assert.equal(ignored.status, 204);
    await listener.settled();

    const clips = calls.filter((call) => call.url === "https://web.kick.com/api/v1/clips");
    assert.equal(clips.length, 1);
    assert.equal(calls.some((call) => call.url.startsWith("https://api.kick.com/public/v1/chat")), false);
    assert.equal(calls.some((call) => call.url === media || call.url.includes("playback") || call.url.includes("m3u8")), false);
    const finalize = calls.find((call) => call.url.endsWith("/finalize"));
    assert.deepEqual(JSON.parse(finalize.body), { title: "yayin", trim_duration: 180, trim_start: 420 });
    const waited = order.indexOf("wait:90000");
    const opened = order.findIndex((step) => step.startsWith("POST https://web.kick.com/api/v1/clips"));
    assert.equal(waited > -1 && waited < opened, true);
    assert.equal(order.includes("montage"), true);

    const saved = await store.read("abc123abc123abcd");
    assert.equal(saved.record.kind, "panel");
    assert.equal(saved.record.ownerId, "42");
    assert.equal(saved.record.channel, "ada_kick");
    assert.equal(saved.record.user, "ada_kick");
    assert.notEqual(saved.record.user, "fan_one");
    assert.equal(saved.record.score, 20);
    assert.equal(saved.record.expiresAt - saved.record.createdAt, PANEL_TTL_MS);
    assert.equal(saved.body.subarray(4, 8).toString("ascii"), "ftyp");
    assert.equal((await store.listPanel("42")).length, 1);
    assert.equal((await store.listPanel("99")).length, 0);

    now += LINK_TTL_MS;
    assert.ok(await store.read("abc123abc123abcd"));
    now += PANEL_TTL_MS - LINK_TTL_MS;
    assert.equal(await store.read("abc123abc123abcd"), null);
  } finally {
    await listener.settled();
    listener.close();
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a second !clip is rejected while one montage is still in flight", async () => {
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let waits = 0;
  const chats = [];
  const info = [];
  const now = 1_700_000_000_000;
  const clipId = "clip_01M7NY93KEKR2FRKCAMJJE8HT5";
  const videoId = "01a1eb77-7548-7eb2-b09e-8ff7f882ce76";
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-busy-"));
  const video = Buffer.alloc(20);
  video.writeUInt32BE(20, 0);
  video.write("ftyp", 4, "ascii");
  video.write("isom", 8, "ascii");
  const store = createClipStore({
    directory,
    now: () => now,
    createId: () => "abc123abc123abcd",
  });
  const listener = createKickListener({
    publicKey,
    now: () => now,
    delay: async () => {
      waits += 1;
      await gate;
    },
    fetchImpl: async (url, options = {}) => {
      const target = String(url);
      const method = options.method || "GET";
      if (target.startsWith("https://api.kick.com/public/v1/events/subscriptions") && method === "POST") {
        return jsonResponse(200, {
          data: [{ name: "chat.message.sent", version: 1, subscription_id: "01HZ8X9K2M4N6P8Q0R2S4T6V8W", error: "" }],
        });
      }
      if (target === "https://kick.com/api/v2/channels/ada_kick/info") {
        info.push(target);
        return jsonResponse(200, {
          slug: "ada_kick",
          livestream: { is_live: true, vod_id: videoId, session_title: "yayin" },
        });
      }
      if (target === "https://web.kick.com/api/v1/clips" && method === "POST") {
        return jsonResponse(200, { data: { id: clipId, source_duration: 600 } });
      }
      if (target === `https://web.kick.com/api/v1/clips/${clipId}/finalize` && method === "POST") {
        return jsonResponse(200, { data: { id: clipId, title: "yayin" } });
      }
      if (target.startsWith("https://api.kick.com/public/v1/chat")) {
        chats.push(JSON.parse(String(options.body)).content);
        return jsonResponse(200, { message: "OK" });
      }
      throw new Error(`${method} ${target}`);
    },
    accountFor: () => ({
      channel: "ada_kick",
      userId: "42",
      mode: "everyone",
      assignees: [],
    }),
    bearerFor: async () => "kick-user-access",
    clips: store,
    montage: async () => ({ ok: true, bytes: video, layout: "detected", note: "bulundu" }),
  });

  async function send(messageId) {
    const raw = eventBody({ user: "mod_efe" });
    const timestamp = new Date(now).toISOString();
    return listener.receive({
      rawBody: Buffer.from(raw),
      headers: {
        messageId,
        timestamp,
        signature: signBody(messageId, timestamp, raw),
        type: "chat.message.sent",
        version: "1",
      },
    });
  }

  try {
    const started = await listener.start({
      sessionId: "s1",
      channel: "ada_kick",
      userId: "42",
      origin: "http://127.0.0.1:5173",
    });
    assert.equal(started.started, true);
    const first = await send("BUSYMSG2M4N6P8Q0R2S4T6V01");
    assert.equal(first.status, 204);
    for (let i = 0; i < 50 && waits < 1; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(waits, 1);
    assert.equal(info.length, 1);
    const second = await send("BUSYMSG2M4N6P8Q0R2S4T6V02");
    assert.equal(second.status, 204);
    for (let i = 0; i < 50 && chats.length < 1; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(chats.length, 1);
    assert.match(chats[0], /zaten hazırlanıyor/);
    assert.equal(chats[0].includes("/clips/"), false);
    assert.equal(info.length, 1);
    assert.equal(waits, 1);
    release();
    await listener.settled();
    assert.equal(waits, 1);
    assert.equal(info.length, 1);
    assert.equal(chats.some((line) => line.includes(`https://kick.com/ada_kick/clips/${clipId}`)), true);
    const saved = await store.read("abc123abc123abcd");
    assert.equal(saved.record.ownerId, "42");
  } finally {
    release();
    await listener.settled();
    listener.close();
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

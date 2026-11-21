import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LINK_TTL_MS, PANEL_TTL_MS } from "../src/clips.js";
import { createAuthService } from "./auth.js";
import { createAuthMiddleware, readCookie, SESSION_COOKIE } from "./auth-http.js";
import { createClipMiddleware } from "./clip-api.js";
import { createClipStore } from "./clip-store.js";

const ENV = {
  KICK_CLIENT_ID: "kick-client",
  KICK_CLIENT_SECRET: "kick-secret-value",
};

function tinyMp4() {
  const bytes = Buffer.alloc(20);
  bytes.writeUInt32BE(20, 0);
  bytes.write("ftyp", 4, "ascii");
  bytes.write("isom", 8, "ascii");
  return bytes;
}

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

function request(port, method, pathname, { cookie } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    const req = http.request({ hostname: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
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
          type: res.headers["content-type"] || "",
          cookie: Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [],
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function sessionCookie(setCookie) {
  return setCookie[0].split(";")[0];
}

test("the panel lists the kick user's shorts and deletes them after one day", async () => {
  let profile = { userId: 42, slug: "Ada_Kick" };
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.startsWith("https://id.kick.com/oauth/token")) {
      return jsonResponse(200, { access_token: "kick-access-token", refresh_token: "kick-refresh-token" });
    }
    if (target.startsWith("https://api.kick.com/public/v1/users")) {
      return jsonResponse(200, { data: [{ user_id: profile.userId, name: "berkanlol" }] });
    }
    if (target.startsWith("https://api.kick.com/public/v1/channels")) {
      return jsonResponse(200, { data: [{ broadcaster_user_id: profile.userId, slug: profile.slug }] });
    }
    throw new Error(target);
  };

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-panel-"));
  let now = 1_700_000_000_000;
  let serial = 0;
  const store = createClipStore({
    directory,
    now: () => now,
    createId: () => {
      serial += 1;
      return `abc123abc123ab${serial.toString(16).padStart(2, "0")}`;
    },
  });
  const auth = createAuthService({ env: ENV, fetchImpl });
  const authMiddleware = createAuthMiddleware(auth);
  const clipMiddleware = createClipMiddleware(store, {
    panelFor(req) {
      const session = auth.sessionFromId(readCookie(req.headers.cookie, SESSION_COOKIE));
      const account = session ? auth.kickAccount(session.id) : null;
      return account?.userId ? { ownerId: account.userId } : null;
    },
  });
  const server = await listen((req, res, next) => {
    authMiddleware(req, res, () => clipMiddleware(req, res, next));
  });
  const port = server.address().port;

  async function kickLogin() {
    const started = await request(port, "GET", "/oauth/kick?channel=berkanlol");
    assert.equal(started.status, 302);
    const state = new URL(started.location).searchParams.get("state");
    const back = await request(
      port,
      "GET",
      `/oauth/kick?code=kick-code&state=${encodeURIComponent(state)}&channel=typed_name`,
    );
    return sessionCookie(back.cookie);
  }

  try {
    const cookie = await kickLogin();
    const session = await request(port, "GET", "/api/auth/session", { cookie });
    assert.equal(session.json.signedIn, true);
    assert.equal(session.json.google, null);
    assert.equal(session.json.accounts.kick.channel, "ada_kick");

    const video = tinyMp4();
    const mine = await store.savePanel({
      ownerId: "42",
      channel: "ada_kick",
      bytes: video,
      score: 20,
    });
    const theirs = await store.savePanel({
      ownerId: "7",
      channel: "other_kick",
      bytes: video,
      score: 30,
    });
    await store.saveVideo({
      platform: "kick",
      channel: "ada_kick",
      user: "efe",
      mode: "everyone",
      assignees: [],
      ownerId: "42",
      bytes: video,
    });
    assert.equal(mine.expiresAt - mine.createdAt, PANEL_TTL_MS);

    const locked = await request(port, "GET", "/api/panel?ownerId=7&channel=other_kick");
    assert.equal(locked.status, 401);
    assert.equal(locked.json.videos, undefined);

    const panel = await request(port, "GET", "/api/panel?ownerId=7&channel=typed_name", { cookie });
    assert.equal(panel.status, 200);
    assert.equal(panel.json.videos.length, 1);
    assert.equal(panel.json.videos[0].id, mine.id);
    assert.equal(panel.json.videos[0].url, `/clips/${mine.id}`);
    assert.equal(panel.json.videos[0].channel, "ada_kick");
    assert.equal(panel.json.videos[0].score, 20);
    assert.equal(panel.json.videos[0].expiresAt - panel.json.videos[0].createdAt, PANEL_TTL_MS);
    assert.equal(JSON.stringify(panel.json).includes("kick-access-token"), false);
    assert.equal(JSON.stringify(panel.json).includes("kick-secret-value"), false);
    assert.equal(JSON.stringify(panel.json).includes("other_kick"), false);
    assert.equal(JSON.stringify(panel.json).includes("typed_name"), false);
    assert.equal("ownerId" in panel.json.videos[0], false);

    const anonymous = await request(port, "GET", mine.url);
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.type.includes("video/mp4"), false);
    assert.equal(anonymous.text.includes("ftyp"), false);

    const file = await request(port, "GET", mine.url, { cookie });
    assert.equal(file.status, 200);
    assert.equal(file.type.includes("video/mp4"), true);
    assert.equal(file.text.includes("ftyp"), true);

    profile = { userId: 7, slug: "Other_Kick" };
    const otherCookie = await kickLogin();
    const stolen = await request(port, "GET", mine.url, { cookie: otherCookie });
    assert.equal(stolen.status, 401);
    assert.equal(stolen.text.includes("ftyp"), false);

    const otherPanel = await request(port, "GET", "/api/panel", { cookie: otherCookie });
    assert.equal(otherPanel.json.videos.length, 1);
    assert.equal(otherPanel.json.videos[0].id, theirs.id);
    assert.equal(otherPanel.json.videos[0].channel, "other_kick");

    now += LINK_TTL_MS;
    const still = await request(port, "GET", "/api/panel", { cookie });
    assert.equal(still.json.videos.length, 1);
    assert.equal(still.json.videos[0].id, mine.id);

    now += PANEL_TTL_MS - LINK_TTL_MS;
    const gone = await request(port, "GET", "/api/panel", { cookie });
    assert.deepEqual(gone.json.videos, []);
    const missing = await request(port, "GET", mine.url);
    assert.equal(missing.status, 404);
    await assert.rejects(fs.stat(path.join(directory, `${mine.id}.mp4`)));
  } finally {
    auth.close();
    store.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

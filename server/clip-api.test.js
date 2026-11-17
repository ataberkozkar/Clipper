import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LINK_TTL_MS } from "../src/clips.js";
import { createClipMiddleware } from "./clip-api.js";
import { createClipStore } from "./clip-store.js";

async function listen(middleware) {
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      if (res.writableEnded) return;
      res.statusCode = 404;
      res.end("next");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

function request(port, method, pathname, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers: payload
          ? {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
            }
          : {},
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
          resolve({ status: res.statusCode, text, json });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("the same-origin URL serves the file, then 404s after the test clock expires", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-api-"));
  let now = 1_700_000_000_000;
  let serial = 0;
  const store = createClipStore({
    directory,
    ttlMs: 1_000,
    now: () => now,
    createId: () => {
      serial += 1;
      return `abc123abc123ab${serial.toString(16).padStart(2, "0")}`;
    },
  });
  const server = await listen(createClipMiddleware(store));
  const port = server.address().port;
  try {
    const denied = await request(port, "POST", "/api/clips", {
      platform: "kick",
      channel: "yayin_kick",
      user: "kaya",
      mode: "assigned",
      assignees: ["mod_efe"],
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.ok, false);
    assert.equal(denied.json.code, "denied");
    assert.deepEqual(await fs.readdir(directory), []);

    const created = await request(port, "POST", "/api/clips", {
      platform: "kick",
      channel: "yayin_kick",
      user: "mod_efe",
      mode: "assigned",
      assignees: ["mod_efe"],
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.url, "/clips/abc123abc123ab01");
    assert.equal(created.json.url.includes("http"), false);
    assert.equal(LINK_TTL_MS, 30 * 60 * 1000);

    const download = await request(port, "GET", created.json.url);
    assert.equal(download.status, 200);
    assert.match(download.text, /bu sitenin kendi adresinde/);
    assert.match(download.text, /İsteyen: mod_efe/);
    assert.match(download.text, /2,5 dakika önce, 2,5 dakika sonra/);

    const outsider = await request(port, "POST", "/api/clips", {
      platform: "twitch",
      channel: "yayin_twitch",
      user: "herhangi_ad",
      mode: "everyone",
      assignees: [],
    });
    assert.equal(outsider.status, 201);
    assert.match(outsider.json.url, /^\/clips\/[a-f0-9]{16,64}$/);

    const prefixed = await request(port, "POST", "/Clipper/api/clips", {
      platform: "kick",
      channel: "yayin_kick",
      user: "mod_efe",
      mode: "assigned",
      assignees: ["mod_efe"],
    });
    assert.equal(prefixed.status, 201);
    assert.equal(prefixed.json.url, "/Clipper/clips/abc123abc123ab03");
    const prefixedFile = await request(port, "GET", prefixed.json.url);
    assert.equal(prefixedFile.status, 200);
    assert.match(prefixedFile.text, /İsteyen: mod_efe/);

    now += 1_000;
    const expired = await request(port, "GET", created.json.url);
    assert.equal(expired.status, 404);
    assert.match(expired.text, /silindi/);
    await assert.rejects(fs.stat(path.join(directory, "abc123abc123ab01.txt")));

    const escaped = await request(port, "GET", "/clips/../package.json");
    assert.equal(escaped.status, 404);
    assert.equal(escaped.text, "next");
  } finally {
    store.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

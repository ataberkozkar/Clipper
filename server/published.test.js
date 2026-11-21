import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { connectControl } from "../src/auth-client.js";
import { createHostServer } from "./host.js";
import { createPublishedHandler } from "./published.js";

const SECRET = "kick-secret-value";
const CLIENT_ID = "kick-client";

function configuredEnv() {
  return {
    KICK_CLIENT_ID: CLIENT_ID,
    KICK_CLIENT_SECRET: SECRET,
  };
}

async function withHandler(env, run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-published-"));
  const handle = createPublishedHandler({ env, directory });
  try {
    await run(handle);
  } finally {
    handle.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("session json says kick is configured when both Kick env values are set", async () => {
  await withHandler(configuredEnv(), async (handle) => {
    const response = await handle(new Request("https://clipper.apps.grok.bot/api/auth/session"));
    const type = response.headers.get("content-type") || "";
    const text = await response.text();
    const body = JSON.parse(text);
    assert.equal(response.status, 200);
    assert.equal(type.startsWith("application/json"), true);
    assert.equal(type.includes("text/html"), false);
    assert.equal(body.providers.kick.configured, true);
    assert.equal(text.includes(SECRET), false);
    assert.equal(text.includes("<!doctype"), false);
  });
});

test("a session read with no Origin on the published host is json", async () => {
  await withHandler(configuredEnv(), async (handle) => {
    const response = await handle(new Request("https://internal.vercel.app/api/auth/session", {
      headers: { host: "internal.vercel.app" },
    }));
    const type = response.headers.get("content-type") || "";
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(type.startsWith("application/json"), true);
    assert.equal(body.ok, true);
    assert.equal(body.providers.kick.configured, true);
    assert.equal(body.providers.google.configured, false);
  });
});

test("session json says kick is not configured unless both env values are set", async () => {
  await withHandler({ KICK_CLIENT_ID: CLIENT_ID }, async (handle) => {
    const response = await handle(new Request("https://clipper.apps.grok.bot/api/auth/session"));
    const body = await response.json();
    assert.equal(response.headers.get("content-type").startsWith("application/json"), true);
    assert.equal(body.providers.kick.configured, false);
  });
  await withHandler({ KICK_CLIENT_SECRET: SECRET }, async (handle) => {
    const response = await handle(new Request("http://127.0.0.1:4173/api/auth/session"));
    const body = await response.json();
    assert.equal(body.providers.kick.configured, false);
    assert.equal(JSON.stringify(body).includes(SECRET), false);
  });
});

test("panel, webhook, oauth, and clip routes answer as themselves", async () => {
  await withHandler(configuredEnv(), async (handle) => {
    const panel = await handle(new Request("https://clipper.apps.grok.bot/api/panel"));
    const panelType = panel.headers.get("content-type") || "";
    const panelBody = await panel.json();
    assert.equal(panel.status, 401);
    assert.equal(panelType.startsWith("application/json"), true);
    assert.equal(panelBody.code, "kick");

    const webhook = await handle(new Request("https://clipper.apps.grok.bot/kick/webhook", { method: "POST", body: "{}" }));
    const webhookType = webhook.headers.get("content-type") || "";
    const webhookBody = await webhook.json();
    assert.equal(webhook.status, 401);
    assert.equal(webhookType.startsWith("application/json"), true);
    assert.equal(webhookBody.code, "signature");

    const oauth = await handle(new Request("https://clipper.apps.grok.bot/oauth/kick"));
    assert.equal(oauth.status, 302);
    const location = oauth.headers.get("location") || "";
    assert.equal(location.startsWith("https://id.kick.com/oauth/authorize"), true);
    assert.equal(location.includes(SECRET), false);
    assert.equal(location.includes("client_id=kick-client"), true);

    const clip = await handle(new Request("https://clipper.apps.grok.bot/clips/0123456789abcdef"));
    const clipType = clip.headers.get("content-type") || "";
    assert.equal(clip.status, 404);
    assert.equal(clipType.startsWith("text/plain"), true);
    assert.equal(clipType.includes("text/html"), false);
  });
});

test("the session route reads Kick and Google credentials when the request is handled", async () => {
  const previous = {
    KICK_CLIENT_ID: process.env.KICK_CLIENT_ID,
    KICK_CLIENT_SECRET: process.env.KICK_CLIENT_SECRET,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  };
  const googleSecret = "google-secret-value";
  process.env.KICK_CLIENT_ID = CLIENT_ID;
  process.env.KICK_CLIENT_SECRET = SECRET;
  process.env.GOOGLE_CLIENT_ID = "google-client";
  process.env.GOOGLE_CLIENT_SECRET = googleSecret;
  try {
    const { closePublished } = await import("./published.js");
    closePublished();
    const route = await import("../app/api/auth/session/route.js");
    const hostRoute = await import("../api/auth/session.js");
    const response = await route.GET(new Request("https://clipper.apps.grok.bot/api/auth/session"));
    const hostResponse = await hostRoute.GET(new Request("https://clipper.apps.grok.bot/api/auth/session"));
    const hostOnly = JSON.parse(await hostResponse.text());
    assert.equal(hostResponse.headers.get("content-type").startsWith("application/json"), true);
    assert.equal(hostOnly.providers.kick.configured, true);
    assert.equal(hostOnly.providers.google.configured, true);
    const type = response.headers.get("content-type") || "";
    const text = await response.text();
    const body = JSON.parse(text);
    assert.equal(response.status, 200);
    assert.equal(type.startsWith("application/json"), true);
    assert.equal(body.providers.kick.configured, true);
    assert.equal(body.providers.google.configured, true);
    assert.equal(connectControl("kick", {
      configured: body.providers.kick.configured,
      signedIn: body.signedIn,
    }).text, "Kick ile giriş yap");
    assert.equal(text.includes(SECRET), false);
    assert.equal(text.includes(googleSecret), false);

    delete process.env.KICK_CLIENT_ID;
    delete process.env.KICK_CLIENT_SECRET;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    const fromHost = await route.GET(new Request("https://clipper.apps.grok.bot/api/auth/session"), {
      env: {
        KICK_CLIENT_ID: CLIENT_ID,
        KICK_CLIENT_SECRET: SECRET,
        GOOGLE_CLIENT_ID: "google-client",
        GOOGLE_CLIENT_SECRET: googleSecret,
      },
    });
    const hostText = await fromHost.text();
    const hostBody = JSON.parse(hostText);
    assert.equal(fromHost.headers.get("content-type").startsWith("application/json"), true);
    assert.equal(hostBody.providers.kick.configured, true);
    assert.equal(hostBody.providers.google.configured, true);
    assert.equal(connectControl("kick", {
      configured: hostBody.providers.kick.configured,
      signedIn: hostBody.signedIn,
    }).text, "Kick ile giriş yap");
    assert.equal(hostText.includes(SECRET), false);
    assert.equal(hostText.includes(googleSecret), false);
    closePublished();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("the published route modules call the same handler", async () => {
  const routes = [
    ["../app/api/auth/session/route.js", "GET"],
    ["../app/api/auth/logout/route.js", "POST"],
    ["../app/api/auth/account/route.js", "POST"],
    ["../app/api/auth/google/start/route.js", "GET"],
    ["../app/api/auth/google/callback/route.js", "GET"],
    ["../app/api/auth/kick/start/route.js", "GET"],
    ["../app/api/auth/kick/callback/route.js", "GET"],
    ["../app/api/auth/twitch/start/route.js", "GET"],
    ["../app/api/auth/twitch/callback/route.js", "GET"],
    ["../app/oauth/kick/route.js", "GET"],
    ["../app/api/panel/route.js", "GET"],
    ["../app/api/clips/route.js", "POST"],
    ["../app/clips/[id]/route.js", "GET"],
    ["../app/kick/webhook/route.js", "POST"],
    ["../api/auth/session.js", "GET"],
    ["../api/oauth/kick.js", "GET"],
    ["../api/kick/webhook.js", "POST"],
    ["../api/clip-files/[id].js", "GET"],
  ];
  for (const [specifier, method] of routes) {
    const route = await import(specifier);
    assert.equal(typeof route.GET, "function");
    assert.equal(typeof route.POST, "function");
    assert.equal(route.runtime, "nodejs");
    assert.equal(route.dynamic, "force-dynamic");
    assert.equal(typeof route[method], "function");
  }
});

test("the node host returns session json instead of the html shell", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-host-"));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-static-"));
  await fs.writeFile(path.join(root, "index.html"), "<!doctype html><title>shell</title>");
  const server = createHostServer({ env: configuredEnv(), directory, root });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const response = await new Promise((resolve, reject) => {
      const req = http.request({ hostname: "127.0.0.1", port, path: "/api/auth/session", method: "GET" }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({
          status: res.statusCode,
          type: res.headers["content-type"] || "",
          text: Buffer.concat(chunks).toString("utf8"),
        }));
      });
      req.on("error", reject);
      req.end();
    });
    const body = JSON.parse(response.text);
    assert.equal(response.status, 200);
    assert.equal(response.type.startsWith("application/json"), true);
    assert.equal(body.providers.kick.configured, true);
    assert.equal(response.text.includes(SECRET), false);
    assert.equal(response.text.includes("<!doctype"), false);
  } finally {
    server.site.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LINK_TTL_MS } from "../src/clips.js";
import { createClipMiddleware } from "./clip-api.js";
import { createClipStore } from "./clip-store.js";
import { clipMediaUrl, parseKickClipUrl, renderStacked, resolveKickClipMedia } from "./montage.js";

const CLIP_ID = "clip_01M7NY93KEKR2FRKCAMJJE8HT5";
const SCREEN = [20, 80, 240];
const SKIN = [240, 160, 112];

function run(command, args) {
  return execFileSync(command, args, { stdio: ["ignore", "pipe", "pipe"] });
}

function encode(file, filter) {
  const args = [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "color=c=0x1450F0:s=1280x720:d=1:r=8",
  ];
  if (filter) args.push("-vf", filter);
  args.push("-pix_fmt", "yuv420p", file);
  run("ffmpeg", args);
}

function probe(file) {
  const raw = run("ffprobe", [
    "-v", "error",
    "-show_entries", "stream=width,height,codec_name:format_tags=comment",
    "-of", "json",
    file,
  ]);
  return JSON.parse(raw.toString("utf8"));
}

function halfAverage(file, y) {
  const raw = run("ffmpeg", [
    "-v", "error",
    "-i", file,
    "-vf", `crop=1080:960:0:${y},scale=1:1:flags=area`,
    "-frames:v", "1",
    "-f", "rawvideo",
    "-pix_fmt", "rgb24",
    "pipe:1",
  ]);
  return [raw[0], raw[1], raw[2]];
}

function distance(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

test("a Kick clip URL resolves only to that clip's media", async () => {
  const page = `https://kick.com/Ada_Kick/clips/${CLIP_ID}`;
  assert.equal(parseKickClipUrl(page)?.id, CLIP_ID);
  assert.equal(parseKickClipUrl("https://example.invalid/secret.m3u8"), null);
  const media = `https://clips.kick.com/clips/ab/${CLIP_ID}/playlist.m3u8`;
  assert.equal(clipMediaUrl(CLIP_ID, media), media);
  assert.equal(clipMediaUrl(CLIP_ID, "https://example.invalid/secret.m3u8"), "");
  assert.equal(clipMediaUrl(CLIP_ID, `https://clips.kick.com/live/${CLIP_ID}/playlist.m3u8`), "");
  assert.equal(clipMediaUrl("clip_other", media), "");

  const calls = [];
  const resolved = await resolveKickClipMedia({
    pageUrl: page,
    fetchImpl: async (url) => {
      calls.push(String(url));
      return {
        ok: true,
        async text() {
          return JSON.stringify({ clip: { video_url: media, playback_url: "https://example.invalid/secret.m3u8" } });
        },
      };
    },
  });
  assert.equal(resolved, media);
  assert.deepEqual(calls, [`https://kick.com/api/v2/clips/${CLIP_ID}`]);

  const rejected = await resolveKickClipMedia({
    pageUrl: page,
    fetchImpl: async () => ({
      ok: true,
      async text() {
        return JSON.stringify({ clip: { video_url: "https://example.invalid/secret.m3u8" } });
      },
    }),
  });
  assert.equal(rejected, "");
});

test("a fixture with a screen and a face lands in the top and bottom halves", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-montage-"));
  const fixture = path.join(directory, "fixture.mp4");
  const output = path.join(directory, "stacked.mp4");
  const filter = [
    "drawbox=x=40:y=36:w=280:h=180:color=0xF0A070:t=fill",
    "drawbox=x=70:y=60:w=48:h=48:color=0x101010:t=fill",
    "drawbox=x=200:y=60:w=48:h=48:color=0x101010:t=fill",
  ].join(",");
  try {
    encode(fixture, filter);
    const rendered = await renderStacked(fixture, output);
    assert.equal(rendered.layout.method, "detected");
    assert.match(rendered.note, /Ekran üstte, kamera altta/);
    assert.match(rendered.note, /görüntüden bulundu/);

    const info = probe(output);
    const stream = info.streams[0];
    const comment = info.format?.tags?.comment ?? "";
    const top = halfAverage(output, 0);
    const bottom = halfAverage(output, 960);
    const detail = JSON.stringify({ stream, comment, top, bottom, face: rendered.layout.face, screen: rendered.layout.screen });
    assert.equal(stream.width, 1080, detail);
    assert.equal(stream.height, 1920, detail);
    assert.equal(stream.codec_name, "h264", detail);
    assert.match(comment, /görüntüden bulundu/, detail);
    assert.equal(distance(top, SCREEN) < distance(top, SKIN), true, detail);
    assert.equal(distance(bottom, SKIN) < distance(bottom, SCREEN), true, detail);
    const stat = await fs.stat(output);
    assert.equal(stat.size > 1000, true);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a frame with no face uses the fallback and says so in the file", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-fallback-"));
  const fixture = path.join(directory, "flat.mp4");
  const output = path.join(directory, "stacked.mp4");
  try {
    encode(fixture, "");
    const rendered = await renderStacked(fixture, output);
    assert.equal(rendered.layout.method, "fallback");
    const info = probe(output);
    assert.equal(info.streams[0].width, 1080);
    assert.equal(info.streams[0].height, 1920);
    assert.match(info.format?.tags?.comment ?? "", /Yedek kadraj/);
    assert.match(rendered.note, /Yedek kadraj/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("the stacked file is served from this origin and deleted on the store clock", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-serve-"));
  const fixture = path.join(directory, "fixture.mp4");
  const output = path.join(directory, "stacked.mp4");
  const filter = [
    "drawbox=x=40:y=36:w=280:h=180:color=0xF0A070:t=fill",
    "drawbox=x=70:y=60:w=48:h=48:color=0x101010:t=fill",
    "drawbox=x=200:y=60:w=48:h=48:color=0x101010:t=fill",
  ].join(",");
  let now = 1_700_000_000_000;
  const store = createClipStore({
    directory,
    ttlMs: 1_000,
    now: () => now,
    createId: () => "abc123abc123abcd",
  });
  const ownerCookie = "clipper_sid=owner";
  const server = http.createServer((req, res) => {
    createClipMiddleware(store, {
      panelFor(req) {
        return req.headers.cookie === ownerCookie ? { ownerId: "42" } : null;
      },
    })(req, res, () => {
      res.statusCode = 404;
      res.end("next");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    encode(fixture, filter);
    await renderStacked(fixture, output);
    const bytes = await fs.readFile(output);
    const saved = await store.saveVideo({
      platform: "kick",
      channel: "yayin",
      user: "efe",
      mode: "assigned",
      assignees: ["efe"],
      bytes,
      ownerId: "42",
      layout: "detected",
      layoutNote: "Ekran üstte, kamera altta. Yüz kamerası ve ekran görüntüden bulundu.",
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.expiresAt - saved.createdAt, 1_000);
    assert.equal(LINK_TTL_MS, 30 * 60 * 1000);

    function fetchClip(cookie) {
      return new Promise((resolve, reject) => {
        const req = http.request({
          hostname: "127.0.0.1",
          port,
          path: saved.url,
          method: "GET",
          headers: cookie ? { Cookie: cookie } : {},
        }, (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => resolve({
            status: res.statusCode,
            type: res.headers["content-type"],
            disposition: res.headers["content-disposition"],
            body: Buffer.concat(chunks),
          }));
        });
        req.on("error", reject);
        req.end();
      });
    }

    const locked = await fetchClip();
    assert.equal(locked.status, 401);
    assert.equal(locked.type.startsWith("text/plain"), true);
    assert.equal(locked.body.equals(bytes), false);
    assert.equal(locked.body.includes(Buffer.from("ftyp")), false);

    const response = await fetchClip(ownerCookie);
    assert.equal(response.status, 200);
    assert.equal(response.type, "video/mp4");
    assert.match(response.disposition, /clipper-abc123abc123abcd\.mp4/);
    assert.equal(response.body.equals(bytes), true);
    assert.equal(response.body.subarray(4, 8).toString("ascii"), "ftyp");

    now += 1_000;
    const expired = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}${saved.url}`, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }).on("error", reject);
    });
    assert.equal(expired, 404);
    await assert.rejects(fs.stat(path.join(directory, "abc123abc123abcd.mp4")));
    await assert.rejects(fs.stat(path.join(directory, "abc123abc123abcd.txt")));
  } finally {
    store.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

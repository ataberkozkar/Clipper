import assert from "node:assert/strict";
import test from "node:test";
import { CLIP_AFTER_MS, CLIP_BEFORE_MS } from "../src/clips.js";
import { KICK_CLIP_MAX_SECONDS, KICK_CLIP_WAIT_MS, createKickClip, kickClipWindow } from "./kick-clip.js";

const CLIP_ID = "clip_01M7NY93KEKR2FRKCAMJJE8HT5";
const VIDEO_ID = "01a1eb77-7548-7eb2-b09e-8ff7f882ce76";
const MEDIA = "https://example.invalid/secret.m3u8";

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(body);
    },
  };
}

test("the trim is 90 seconds before and 90 seconds after, 180 total", () => {
  assert.equal(CLIP_BEFORE_MS, 90_000);
  assert.equal(CLIP_AFTER_MS, 90_000);
  assert.equal(KICK_CLIP_WAIT_MS, 90_000);
  assert.equal(KICK_CLIP_MAX_SECONDS, 180);
  const window = kickClipWindow(600);
  assert.equal(window.trim_duration, 180);
  assert.equal(window.trim_start, 420);
  assert.equal(window.beforeSeconds, 90);
  assert.equal(window.afterSeconds, 90);
  assert.equal(window.trim_start + window.trim_duration, 600);
  assert.equal(window.trim_duration, window.beforeSeconds + window.afterSeconds);
  assert.equal(kickClipWindow(90).trim_start, 0);
  assert.equal(kickClipWindow("600"), null);
});

test("an allowed clip waits 90 seconds, then finalizes 180 seconds ending then", async () => {
  const calls = [];
  const result = await createKickClip({
    accessToken: "kick-user-access",
    channel: "Ada_Kick",
    delay: async (ms) => {
      calls.push({ url: "wait", method: "WAIT", body: String(ms), authorization: "" });
    },
    fetchImpl: async (url, options = {}) => {
      const target = String(url);
      calls.push({
        url: target,
        method: options.method || "GET",
        body: options.body ? String(options.body) : "",
        authorization: options.headers?.Authorization || "",
      });
      if (target === "https://kick.com/api/v2/channels/ada_kick/info") {
        return jsonResponse(200, {
          slug: "ada_kick",
          playback_url: MEDIA,
          livestream: {
            is_live: true,
            vod_id: VIDEO_ID,
            session_title: "yayin",
          },
        });
      }
      if (target === "https://web.kick.com/api/v1/clips" && options.method === "POST") {
        return jsonResponse(200, {
          data: { id: CLIP_ID, source_duration: 600, preview_url: MEDIA },
        });
      }
      if (target === `https://web.kick.com/api/v1/clips/${CLIP_ID}/finalize` && options.method === "POST") {
        return jsonResponse(200, { data: { id: CLIP_ID, title: "yayin" } });
      }
      throw new Error(`unexpected ${options.method || "GET"} ${target}`);
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.url, `https://kick.com/ada_kick/clips/${CLIP_ID}`);
  assert.equal(result.beforeSeconds, 90);
  assert.equal(result.afterSeconds, 90);
  assert.equal(result.duration, 180);
  assert.equal(result.trimStart, 420);
  assert.deepEqual(calls.map((call) => call.method), ["GET", "WAIT", "POST", "POST"]);
  assert.equal(calls[1].body, "90000");
  assert.deepEqual(JSON.parse(calls[2].body), { video_id: VIDEO_ID });
  assert.equal(calls[2].authorization, "Bearer kick-user-access");
  assert.deepEqual(JSON.parse(calls[3].body), {
    title: "yayin",
    trim_duration: 180,
    trim_start: 420,
  });
  assert.equal(calls[3].body.includes("300"), false);
  assert.equal(calls.some((call) => call.url.includes("m3u8") || call.url.includes("playback")), false);
  assert.equal(calls.some((call) => call.url === MEDIA), false);
  assert.equal(calls[0].authorization, "");
});

test("a channel that is not live does not call the clip API", async () => {
  const calls = [];
  const result = await createKickClip({
    accessToken: "kick-user-access",
    channel: "ada_kick",
    delay: async () => {
      throw new Error("offline channel waited");
    },
    fetchImpl: async (url) => {
      calls.push(String(url));
      return jsonResponse(200, { slug: "ada_kick", livestream: null, playback_url: MEDIA });
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "offline");
  assert.deepEqual(calls, ["https://kick.com/api/v2/channels/ada_kick/info"]);
});

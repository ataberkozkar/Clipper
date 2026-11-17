import assert from "node:assert/strict";
import test from "node:test";
import { CLIP_BEFORE_MS } from "../src/clips.js";
import { KICK_VIDEO_GAP, captureKickClip, kickVideoAvailable } from "./kick-capture.js";

const SECRET = "super-secret-stream-key";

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

test("a documented Kick livestream has no recording of the previous 2.5 minutes", () => {
  const documented = {
    data: [
      {
        broadcaster_user_id: 42,
        slug: "ada_kick",
        stream_title: "yayin",
        viewer_count: 4,
        started_at: "2023-11-14T22:13:20Z",
        thumbnail: "https://kick.com/img/default-thumbnail-pictures/default2.jpeg",
      },
    ],
    message: "OK",
  };
  assert.equal(kickVideoAvailable(documented), false);
  assert.equal(kickVideoAvailable({ stream: { url: "rtmps://stream.kick.com/live", key: SECRET } }), false);
  assert.equal(
    kickVideoAvailable({ playback_url: "https://example.com/live.m3u8", dvr_window_ms: 3_000 }),
    false,
  );
  assert.equal(CLIP_BEFORE_MS, 2.5 * 60 * 1000);
});

test("the capture asks Kick and still returns a text gap, never the stream key", async () => {
  const calls = [];
  const result = await captureKickClip({
    accessToken: "kick-user-access",
    broadcasterUserId: 42,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), authorization: options.headers?.Authorization || "" });
      if (String(url) !== "https://api.kick.com/public/v1/users/livestreams?user_id=42") {
        throw new Error(`unexpected ${url}`);
      }
      return jsonResponse(200, {
        data: [
          {
            broadcaster_user_id: 42,
            slug: "ada_kick",
            stream_title: "yayin",
            viewer_count: 4,
            stream: { url: "rtmps://stream.kick.com/live", key: SECRET },
            playback_url: "https://example.com/live.m3u8",
            dvr_window_ms: CLIP_BEFORE_MS,
          },
        ],
      });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].authorization, "Bearer kick-user-access");
  assert.equal(result.video, false);
  assert.equal(result.mediaListed, true);
  assert.equal(result.videoGap, KICK_VIDEO_GAP);
  assert.equal(result.videoGap.includes(SECRET), false);
  assert.equal(result.videoGap.includes("example.com"), false);
  assert.match(result.videoGap, /kayıt değildir/);
});

import { normalizeName } from "../src/accounts.js";

/** Kick's clip slider and chat command both reject anything outside this range. */
export const KICK_CLIP_MIN_SECONDS = 10;
export const KICK_CLIP_MAX_SECONDS = 180;

const CHANNEL_INFO = "https://kick.com/api/v2/channels/";
const CLIPS = "https://web.kick.com/api/v1/clips";
const CLIP_ID = /^clip_[0-9A-HJKMNP-TV-Z]{26}$/;
const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Kick's chat command clips the end of the buffer it already has.
 * `sourceDuration` and the result are seconds. The length is always Kick's
 * maximum of 180. There is no field for minutes after the command, and 300
 * is not a legal length.
 */
export function kickClipWindow(sourceDuration) {
  if (typeof sourceDuration !== "number" || !Number.isFinite(sourceDuration) || sourceDuration < 0) {
    return null;
  }
  return {
    trim_duration: KICK_CLIP_MAX_SECONDS,
    trim_start: Math.max(0, sourceDuration - KICK_CLIP_MAX_SECONDS),
  };
}

export function kickClipPage(channel, clipId) {
  const name = normalizeName(channel);
  if (!name.ok || !CLIP_ID.test(clipId)) return "";
  return `https://kick.com/${name.value}/clips/${clipId}`;
}

function clipTitle(value) {
  const title = typeof value === "string" ? value.replace(/[\u0000-\u001F\u007F]/g, "").trim() : "";
  const text = title || "Clip";
  if (text.length <= 50) return text;
  return `${text.slice(0, 47)}...`;
}

function payloadData(body) {
  if (!body || typeof body !== "object") return null;
  const inner = body.data;
  if (inner && typeof inner === "object" && !Array.isArray(inner)) return inner;
  return body;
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

function authHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

/**
 * Creates a clip with Kick's own clip feature and returns Kick's clip page.
 * The livestream document can include a playback address. This function never
 * reads it and never requests a media URL.
 */
export async function createKickClip({ fetchImpl = globalThis.fetch, accessToken, channel } = {}) {
  const name = normalizeName(channel);
  if (!name.ok || typeof accessToken !== "string" || !accessToken) {
    return { ok: false, code: "disconnected" };
  }
  let info;
  try {
    info = await requestJson(fetchImpl, `${CHANNEL_INFO}${encodeURIComponent(name.value)}/info`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  } catch {
    return { ok: false, code: "clip" };
  }
  const live = info.body?.livestream;
  const videoId = typeof live?.vod_id === "string" ? live.vod_id.trim() : "";
  if (!info.ok || !VIDEO_ID.test(videoId)) return { ok: false, code: "offline" };

  let initiated;
  try {
    initiated = await requestJson(fetchImpl, CLIPS, {
      method: "POST",
      headers: authHeaders(accessToken),
      body: JSON.stringify({ video_id: videoId }),
    });
  } catch {
    return { ok: false, code: "clip" };
  }
  const created = payloadData(initiated.body);
  const window = kickClipWindow(created?.source_duration);
  const clipId = typeof created?.id === "string" ? created.id : "";
  if (!initiated.ok || initiated.status === 429) {
    return { ok: false, code: initiated.status === 429 ? "rate" : "clip" };
  }
  if (!window || !CLIP_ID.test(clipId)) return { ok: false, code: "clip" };

  let finalized;
  try {
    finalized = await requestJson(fetchImpl, `${CLIPS}/${clipId}/finalize`, {
      method: "POST",
      headers: authHeaders(accessToken),
      body: JSON.stringify({
        title: clipTitle(live.session_title),
        trim_duration: window.trim_duration,
        trim_start: window.trim_start,
      }),
    });
  } catch {
    return { ok: false, code: "clip" };
  }
  if (!finalized.ok) return { ok: false, code: finalized.status === 429 ? "rate" : "clip" };
  const finished = payloadData(finalized.body);
  const finalId = typeof finished?.id === "string" && CLIP_ID.test(finished.id) ? finished.id : clipId;
  const url = kickClipPage(name.value, finalId);
  if (!url) return { ok: false, code: "clip" };
  return { ok: true, url, duration: window.trim_duration, trimStart: window.trim_start };
}

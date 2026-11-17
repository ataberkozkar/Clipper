import { CLIP_BEFORE_MS } from "../src/clips.js";

/**
 * Kick's public livestream payload has no clip, VOD, or playback field.
 * `stream.url` on a channel is an RTMPS ingest address, and only with
 * `streamkey:read`, which this app does not request. A live playlist URL
 * would still not be the 2.5 minutes before the command, so this module
 * never treats a URL as a recording and never downloads one.
 */
export const KICK_VIDEO_GAP =
  "Eksik olan: Kick açık API'si video baytlarını vermez. Canlı yayın yanıtında geçmiş 2,5 dakikalık kayıt yoktur. Bu dosya bir kayıt değildir.";

const LIVESTREAMS = "https://api.kick.com/public/v1/users/livestreams";

const MEDIA_KEYS = new Set([
  "playback_url",
  "vod_url",
  "clip_url",
  "recording_url",
  "download_url",
  "video_url",
  "source_url",
]);

const WINDOW_KEYS = new Set(["dvr_window_ms", "duration_ms", "rewind_ms"]);

function cleanUserId(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d{0,18}$/.test(value)) return value;
  return "";
}

function hiddenKey(name) {
  return name === "key" || name.includes("stream_key") || name.includes("token") || name.includes("secret");
}

/**
 * True only when the payload itself names a media URL and a window at least
 * as long as the 2.5 minutes before the command. Documented Kick livestream
 * objects do not. This does not fetch the URL.
 */
export function kickVideoAvailable(payload) {
  let media = "";
  let windowMs = 0;
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      const name = key.toLowerCase();
      if (hiddenKey(name)) continue;
      if (MEDIA_KEYS.has(name) && typeof item === "string" && item.startsWith("https://")) media = item;
      if (WINDOW_KEYS.has(name) && typeof item === "number" && item > windowMs) windowMs = item;
      if (item && typeof item === "object") visit(item);
    }
  };
  visit(payload);
  return Boolean(media) && windowMs >= CLIP_BEFORE_MS;
}

/**
 * Asks Kick for the broadcaster's livestream with the OAuth token.
 * The response is metadata. The caller stores {@link KICK_VIDEO_GAP} in a
 * text file and does not label that file as a recording.
 */
export async function captureKickClip({ fetchImpl, accessToken, broadcasterUserId } = {}) {
  const userId = cleanUserId(broadcasterUserId);
  const gap = { video: false, videoGap: KICK_VIDEO_GAP, mediaListed: false };
  if (typeof fetchImpl !== "function" || typeof accessToken !== "string" || !accessToken || !userId) {
    return gap;
  }
  const url = `${LIVESTREAMS}?user_id=${encodeURIComponent(userId)}`;
  try {
    const response = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(12_000),
    });
    const text = await response.text();
    if (!response.ok || text.length > 100_000) return gap;
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { video: false, videoGap: KICK_VIDEO_GAP, mediaListed: kickVideoAvailable(body) };
  } catch {
    return gap;
  }
}

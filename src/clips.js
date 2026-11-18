import { normalizeName, PLATFORMS } from "./accounts.js";

/** 90 seconds before the command, in milliseconds. */
export const CLIP_BEFORE_MS = 90 * 1000;

/** 90 seconds after the command, in milliseconds. */
export const CLIP_AFTER_MS = 90 * 1000;

/** One clip: 180 seconds, 90 before the command and 90 after. */
export const CLIP_TOTAL_MS = CLIP_BEFORE_MS + CLIP_AFTER_MS;

/**
 * How long a download stays on this site.
 * Product lifetime is 30 minutes. Tests may pass a shorter clock to the
 * store; the page and this constant stay at 30 minutes.
 */
export const LINK_TTL_MS = 30 * 60 * 1000;

/**
 * How long a peak-chat Short stays on the signed-in user's panel.
 * The !clip download above stays 30 minutes. This one stays one day.
 */
export const PANEL_TTL_MS = 24 * 60 * 60 * 1000;

const MESSAGES = {
  platform: "Platform yok.",
  disconnected: "Önce kanalı bağla.",
  empty: "Bir kullanıcı adı yaz.",
  invalid: "Kullanıcı adı geçersiz.",
  mode: "Klip izni seçilemedi.",
  denied: "Bu sohbette !clip yalnızca atanan kişilerde.",
};

function clipMode(value) {
  if (value === "everyone" || value === "assigned") return value;
  return null;
}

function assigneeNames(value) {
  const names = [];
  if (!Array.isArray(value)) return names;
  for (const name of value) {
    const parsed = normalizeName(name);
    if (!parsed.ok || names.includes(parsed.value)) continue;
    names.push(parsed.value);
  }
  return names;
}

/**
 * Decides whether a chat user may create one clip.
 * `assigned` allows only names on the streamer's list.
 * `everyone` allows any valid name in that chat.
 */
export function decideClip(input) {
  const source = input && typeof input === "object" ? input : {};
  if (!PLATFORMS.includes(source.platform)) {
    return { ok: false, code: "platform", message: MESSAGES.platform };
  }

  const channel = normalizeName(typeof source.channel === "string" ? source.channel : "");
  if (!channel.ok) {
    return { ok: false, code: "disconnected", message: MESSAGES.disconnected };
  }

  const user = normalizeName(typeof source.user === "string" ? source.user : "");
  if (!user.ok) {
    const code = user.code === "empty" ? "empty" : "invalid";
    return { ok: false, code, message: MESSAGES[code] };
  }

  const mode = clipMode(source.mode);
  if (!mode) return { ok: false, code: "mode", message: MESSAGES.mode };

  const assignees = assigneeNames(source.assignees);
  if (mode === "assigned" && !assignees.includes(user.value)) {
    return { ok: false, code: "denied", message: MESSAGES.denied };
  }

  return {
    ok: true,
    platform: source.platform,
    channel: channel.value,
    user: user.value,
    mode,
    assignees,
    beforeMs: CLIP_BEFORE_MS,
    afterMs: CLIP_AFTER_MS,
    totalMs: CLIP_TOTAL_MS,
    ttlMs: LINK_TTL_MS,
  };
}

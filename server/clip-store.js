import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeName } from "../src/accounts.js";
import { CLIP_BEFORE_MS, CLIP_AFTER_MS, decideClip, LINK_TTL_MS, PANEL_TTL_MS } from "../src/clips.js";
import { renderClipFile } from "../src/clip-file.js";

export { renderClipFile };

const ID_PATTERN = /^[a-f0-9]{16,64}$/;
const OWNED_CAP = 8;

function cleanGap(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
}

/**
 * Stores clip files on disk and deletes each one `ttlMs` after creation.
 * The site passes no ttl, so the product lifetime stays {@link LINK_TTL_MS}.
 */
export function createClipStore({
  directory,
  ttlMs = LINK_TTL_MS,
  now = () => Date.now(),
  createId = () => crypto.randomBytes(12).toString("hex"),
} = {}) {
  if (!directory) throw new Error("clip store needs a directory");
  const timers = new Map();

  function metaPath(id) {
    return path.join(directory, `${id}.json`);
  }

  function mediaPath(id, video) {
    return path.join(directory, `${id}.${video ? "mp4" : "txt"}`);
  }

  async function ensure() {
    await fs.mkdir(directory, { recursive: true });
  }

  function clearTimer(id) {
    const timer = timers.get(id);
    if (!timer) return;
    clearTimeout(timer);
    timers.delete(id);
  }

  async function remove(id) {
    clearTimer(id);
    if (!ID_PATTERN.test(id)) return;
    await fs.rm(mediaPath(id, false), { force: true });
    await fs.rm(mediaPath(id, true), { force: true });
    await fs.rm(metaPath(id), { force: true });
  }

  function schedule(id, expiresAt) {
    clearTimer(id);
    const delay = Math.max(0, expiresAt - now());
    const timer = setTimeout(() => {
      remove(id).catch(() => {});
    }, delay);
    if (typeof timer.unref === "function") timer.unref();
    timers.set(id, timer);
  }

  async function read(id) {
    if (!ID_PATTERN.test(id)) return null;
    let record;
    try {
      record = JSON.parse(await fs.readFile(metaPath(id), "utf8"));
    } catch {
      return null;
    }
    if (!record || typeof record.expiresAt !== "number" || record.expiresAt <= now()) {
      await remove(id);
      return null;
    }
    try {
      const body = await fs.readFile(mediaPath(id, record.video === true));
      return { record, body };
    } catch {
      await remove(id);
      return null;
    }
  }

  function ownerId(value) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
    if (typeof value === "string" && /^[1-9]\d{0,18}$/.test(value)) return value;
    return "";
  }

  async function ownedCount(owner) {
    await ensure();
    let names = [];
    try {
      names = await fs.readdir(directory);
    } catch {
      return 0;
    }
    let count = 0;
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const record = JSON.parse(await fs.readFile(path.join(directory, name), "utf8"));
        if (record?.ownerId === owner && typeof record.expiresAt === "number" && record.expiresAt > now()) {
          count += 1;
        }
      } catch {
        // A broken sidecar is not another clip.
      }
    }
    return count;
  }

  function tooMany(owner) {
    return { ok: false, code: "rate", message: "Bu kanalda çok klip var. Eskisi silinince yeniden dene." };
  }

  async function allocateId() {
    await ensure();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = createId();
      if (!ID_PATTERN.test(id)) throw new Error("clip id is not a safe file name");
      try {
        await fs.access(metaPath(id));
      } catch {
        return id;
      }
    }
    throw new Error("clip id collided");
  }

  function looksLikeMp4(bytes) {
    return Buffer.isBuffer(bytes)
      && bytes.length >= 12
      && bytes.length <= 120 * 1024 * 1024
      && bytes.subarray(4, 8).toString("ascii") === "ftyp";
  }

  async function create(input) {
    const decision = decideClip(input);
    if (!decision.ok) return decision;

    const owner = ownerId(input?.ownerId);
    if (!owner) return { ok: false, code: "kick", message: "Önce Kick ile giriş yap." };
    if (await ownedCount(owner) >= OWNED_CAP) return tooMany(owner);

    const id = await allocateId();
    const createdAt = now();
    const expiresAt = createdAt + ttlMs;
    const record = {
      id,
      platform: decision.platform,
      channel: decision.channel,
      user: decision.user,
      mode: decision.mode,
      ownerId: owner,
      createdAt,
      expiresAt,
      ttlMs,
      beforeMs: CLIP_BEFORE_MS,
      afterMs: CLIP_AFTER_MS,
      video: false,
      videoGap: cleanGap(input?.capture?.videoGap),
      filename: `clipper-${id}.txt`,
    };
    const body = renderClipFile(record);
    await fs.writeFile(metaPath(id), JSON.stringify(record), "utf8");
    await fs.writeFile(mediaPath(id, false), body, "utf8");
    schedule(id, expiresAt);

    return {
      ok: true,
      id,
      url: `/clips/${id}`,
      filename: record.filename,
      createdAt,
      expiresAt,
      ttlMs,
      platform: record.platform,
      channel: record.channel,
      user: record.user,
    };
  }

  async function saveVideo(input) {
    const decision = decideClip(input);
    if (!decision.ok) return decision;
    if (!looksLikeMp4(input?.bytes)) {
      return { ok: false, code: "video", message: "Video dosyası yok." };
    }
    const owner = ownerId(input?.ownerId);
    if (!owner) return { ok: false, code: "owner", message: "Kanal bağlı değil." };
    if (await ownedCount(owner) >= OWNED_CAP) return tooMany(owner);

    const id = await allocateId();
    const createdAt = now();
    const expiresAt = createdAt + ttlMs;
    const layout = input?.layout === "fallback" || input?.layout === "face-only" ? input.layout : "detected";
    const record = {
      id,
      platform: decision.platform,
      channel: decision.channel,
      user: decision.user,
      mode: decision.mode,
      ownerId: owner,
      createdAt,
      expiresAt,
      ttlMs,
      beforeMs: CLIP_BEFORE_MS,
      afterMs: CLIP_AFTER_MS,
      video: true,
      layout,
      layoutNote: cleanGap(input?.layoutNote),
      filename: `clipper-${id}.mp4`,
    };
    await fs.writeFile(metaPath(id), JSON.stringify(record), "utf8");
    await fs.writeFile(mediaPath(id, true), input.bytes);
    schedule(id, expiresAt);

    return {
      ok: true,
      id,
      url: `/clips/${id}`,
      filename: record.filename,
      createdAt,
      expiresAt,
      ttlMs,
      platform: record.platform,
      channel: record.channel,
      user: record.user,
    };
  }

  function panelItem(record) {
    return {
      id: record.id,
      url: `/clips/${record.id}`,
      filename: record.filename,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      score: record.score,
      channel: record.channel,
    };
  }

  /**
   * Stores one peak-chat Short for the Kick user id from OAuth.
   * The file lasts {@link PANEL_TTL_MS}, one day, not the 30-minute !clip link.
   */
  async function savePanel(input) {
    const owner = ownerId(input?.ownerId);
    const channel = normalizeName(typeof input?.channel === "string" ? input.channel : "");
    if (!owner || !channel.ok) return { ok: false, code: "owner", message: "Kanal bağlı değil." };
    if (!looksLikeMp4(input?.bytes)) {
      return { ok: false, code: "video", message: "Video dosyası yok." };
    }
    if (await ownedCount(owner) >= OWNED_CAP) return tooMany(owner);

    const id = await allocateId();
    const createdAt = now();
    const expiresAt = createdAt + PANEL_TTL_MS;
    const layout = input?.layout === "fallback" || input?.layout === "face-only" ? input.layout : "detected";
    const score = Number.isFinite(input?.score) ? Math.max(0, Math.round(input.score)) : 0;
    const record = {
      id,
      kind: "panel",
      platform: "kick",
      channel: channel.value,
      ownerId: owner,
      user: channel.value,
      mode: "everyone",
      createdAt,
      expiresAt,
      ttlMs: PANEL_TTL_MS,
      score,
      beforeMs: CLIP_BEFORE_MS,
      afterMs: CLIP_AFTER_MS,
      video: true,
      layout,
      layoutNote: cleanGap(input?.layoutNote),
      filename: `clipper-${id}.mp4`,
    };
    await fs.writeFile(metaPath(id), JSON.stringify(record), "utf8");
    await fs.writeFile(mediaPath(id, true), input.bytes);
    schedule(id, expiresAt);

    return {
      ok: true,
      ...panelItem(record),
      ttlMs: PANEL_TTL_MS,
      ownerId: owner,
    };
  }

  async function listPanel(owner) {
    const id = ownerId(owner);
    if (!id) return [];
    await ensure();
    let names = [];
    try {
      names = await fs.readdir(directory);
    } catch {
      return [];
    }
    const videos = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const found = await read(name.slice(0, -".json".length));
      if (!found || found.record.kind !== "panel" || found.record.ownerId !== id) continue;
      videos.push(panelItem(found.record));
    }
    videos.sort((left, right) => right.createdAt - left.createdAt || (left.id < right.id ? 1 : -1));
    return videos;
  }

  async function recover() {
    await ensure();
    const names = await fs.readdir(directory);
    const metaIds = new Set();
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -".json".length);
      metaIds.add(id);
      const found = await read(id);
      if (found) schedule(id, found.record.expiresAt);
    }
    for (const name of names) {
      const ext = name.endsWith(".txt") ? ".txt" : name.endsWith(".mp4") ? ".mp4" : "";
      if (!ext) continue;
      const id = name.slice(0, -ext.length);
      if (!metaIds.has(id)) await fs.rm(path.join(directory, name), { force: true });
    }
  }

  function close() {
    for (const id of [...timers.keys()]) clearTimer(id);
  }

  return { create, saveVideo, savePanel, listPanel, read, remove, recover, close };
}

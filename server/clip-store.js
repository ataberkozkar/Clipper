import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CLIP_BEFORE_MS, CLIP_AFTER_MS, decideClip, LINK_TTL_MS } from "../src/clips.js";

const ID_PATTERN = /^[a-f0-9]{16,64}$/;

function lifetimeSentence(ttlMs) {
  if (ttlMs === LINK_TTL_MS) return "30 dakika";
  return `${ttlMs} ms`;
}

function platformLabel(platform) {
  if (platform === "twitch") return "Twitch";
  if (platform === "kick") return "Kick";
  return platform;
}

export function renderClipFile(record) {
  return [
    "Clipper klip",
    "Bu dosya bu sitenin kendi adresinde durur.",
    "Gerçek bir yayın kaydı yok. Kick veya Twitch videosu çekilmedi.",
    "",
    `Platform: ${platformLabel(record.platform)}`,
    `Kanal: ${record.channel}`,
    `İsteyen: ${record.user}`,
    "Pencere: komuttan 2,5 dakika önce, 2,5 dakika sonra",
    "Toplam: 5 dakika",
    `Oluşturulma: ${new Date(record.createdAt).toISOString()}`,
    `İndirme süresi: ${lifetimeSentence(record.ttlMs)}`,
    `Silinme: ${new Date(record.expiresAt).toISOString()}`,
    "Süre dolunca dosya silinir ve bağlantı çalışmaz.",
    "",
  ].join("\n");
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

  function paths(id) {
    return {
      file: path.join(directory, `${id}.txt`),
      meta: path.join(directory, `${id}.json`),
    };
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
    const { file, meta } = paths(id);
    await fs.rm(file, { force: true });
    await fs.rm(meta, { force: true });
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
    const { file, meta } = paths(id);
    let record;
    try {
      record = JSON.parse(await fs.readFile(meta, "utf8"));
    } catch {
      return null;
    }
    if (!record || typeof record.expiresAt !== "number" || record.expiresAt <= now()) {
      await remove(id);
      return null;
    }
    try {
      const body = await fs.readFile(file);
      return { record, body };
    } catch {
      await remove(id);
      return null;
    }
  }

  async function create(input) {
    const decision = decideClip(input);
    if (!decision.ok) return decision;

    await ensure();
    let id = "";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      id = createId();
      if (!ID_PATTERN.test(id)) throw new Error("clip id is not a safe file name");
      try {
        await fs.access(paths(id).meta);
      } catch {
        break;
      }
      id = "";
    }
    if (!id) throw new Error("clip id collided");

    const createdAt = now();
    const expiresAt = createdAt + ttlMs;
    const record = {
      id,
      platform: decision.platform,
      channel: decision.channel,
      user: decision.user,
      mode: decision.mode,
      createdAt,
      expiresAt,
      ttlMs,
      beforeMs: CLIP_BEFORE_MS,
      afterMs: CLIP_AFTER_MS,
      filename: `clipper-${id}.txt`,
    };
    const body = renderClipFile(record);
    const { file, meta } = paths(id);
    await fs.writeFile(meta, JSON.stringify(record), "utf8");
    await fs.writeFile(file, body, "utf8");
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
      if (!name.endsWith(".txt")) continue;
      const id = name.slice(0, -".txt".length);
      if (!metaIds.has(id)) await fs.rm(path.join(directory, name), { force: true });
    }
  }

  function close() {
    for (const id of [...timers.keys()]) clearTimer(id);
  }

  return { create, read, remove, recover, close };
}

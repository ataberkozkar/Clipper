import { CLIP_AFTER_MS, CLIP_BEFORE_MS, CLIP_TOTAL_MS, LINK_TTL_MS } from "./clips.js";

export function clipExpired(expiresAt, now) {
  return typeof expiresAt !== "number" || expiresAt <= now;
}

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
    ...(typeof record.videoGap === "string" && record.videoGap.trim() ? [record.videoGap.trim()] : []),
    "",
    `Platform: ${platformLabel(record.platform)}`,
    `Kanal: ${record.channel}`,
    `İsteyen: ${record.user}`,
    `Pencere: komuttan ${CLIP_BEFORE_MS / 1000} saniye önce, ${CLIP_AFTER_MS / 1000} saniye sonra`,
    `Toplam: ${CLIP_TOTAL_MS / 1000} saniye`,
    `Oluşturulma: ${new Date(record.createdAt).toISOString()}`,
    `İndirme süresi: ${lifetimeSentence(record.ttlMs)}`,
    `Silinme: ${new Date(record.expiresAt).toISOString()}`,
    "Süre dolunca dosya silinir ve bağlantı çalışmaz.",
    "",
  ].join("\n");
}

/** Path of a clip file under a site prefix such as `/` or `/Clipper/`. */
export function clipPublicPath(prefix, id) {
  const base = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return `${base}clips/${id}`;
}

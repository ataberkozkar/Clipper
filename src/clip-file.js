import { LINK_TTL_MS } from "./clips.js";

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
    "Pencere: komuttan 2,5 dakika önce, 2,5 dakika sonra",
    "Toplam: 5 dakika",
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

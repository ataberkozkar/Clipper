const ID = /^[a-f0-9]{16,64}$/;

/**
 * Shorts the signed-in user can open.
 * Only a same-origin `/clips/{id}` link is kept. A typed channel or an
 * outside URL is not a video on the panel.
 */
export function panelEntries(videos, now = Date.now()) {
  if (!Array.isArray(videos)) return [];
  const entries = [];
  for (const video of videos) {
    if (!video || typeof video !== "object") continue;
    if (typeof video.id !== "string" || !ID.test(video.id)) continue;
    if (typeof video.expiresAt !== "number" || video.expiresAt <= now) continue;
    if (video.url !== `/clips/${video.id}`) continue;
    const score = Number.isFinite(video.score) ? Math.max(0, Math.round(video.score)) : 0;
    entries.push({
      id: video.id,
      url: video.url,
      score,
      createdAt: typeof video.createdAt === "number" ? video.createdAt : 0,
      expiresAt: video.expiresAt,
      lifetime: "1 gün",
    });
  }
  return entries;
}

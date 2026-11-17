import assert from "node:assert/strict";
import test from "node:test";
import { LINK_TTL_MS } from "./clips.js";
import { clipExpired, clipPublicPath, renderClipFile } from "./clip-file.js";

test("static files expire on a short clock while the product lifetime stays 30 minutes", () => {
  const createdAt = 1_700_000_000_000;
  assert.equal(clipExpired(createdAt + 1_000, createdAt + 999), false);
  assert.equal(clipExpired(createdAt + 1_000, createdAt + 1_000), true);
  assert.equal(LINK_TTL_MS, 30 * 60 * 1000);
  const body = renderClipFile({
    platform: "kick",
    channel: "yayin",
    user: "efe",
    createdAt,
    expiresAt: createdAt + LINK_TTL_MS,
    ttlMs: LINK_TTL_MS,
  });
  assert.match(body, /İndirme süresi: 30 dakika/);
  assert.match(body, /bu sitenin kendi adresinde/);
  assert.match(body, /Gerçek bir yayın kaydı yok/);
  assert.match(body, /Kick veya Twitch videosu çekilmedi/);
});

test("clip paths stay under the site prefix", () => {
  assert.equal(clipPublicPath("/", "abc123abc123abcd"), "/clips/abc123abc123abcd");
  assert.equal(clipPublicPath("/Clipper/", "abc123abc123abcd"), "/Clipper/clips/abc123abc123abcd");
});

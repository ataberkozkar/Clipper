import assert from "node:assert/strict";
import test from "node:test";
import {
  CLIP_AFTER_MS,
  CLIP_BEFORE_MS,
  CLIP_TOTAL_MS,
  decideClip,
  LINK_TTL_MS,
} from "./clips.js";

test("a clip is 2.5 minutes on each side and the link lives 30 minutes", () => {
  assert.equal(CLIP_BEFORE_MS, 2.5 * 60 * 1000);
  assert.equal(CLIP_AFTER_MS, 2.5 * 60 * 1000);
  assert.equal(CLIP_TOTAL_MS, 5 * 60 * 1000);
  assert.equal(LINK_TTL_MS, 30 * 60 * 1000);
});

test("specific people can clip only when they are assigned", () => {
  const stranger = decideClip({
    platform: "kick",
    channel: "yayin",
    user: "kaya",
    mode: "assigned",
    assignees: ["mod_efe"],
  });
  assert.equal(stranger.ok, false);
  assert.equal(stranger.code, "denied");

  const member = decideClip({
    platform: "kick",
    channel: "@Yayin",
    user: "@Mod_Efe",
    mode: "assigned",
    assignees: ["mod_efe"],
  });
  assert.equal(member.ok, true);
  assert.equal(member.user, "mod_efe");
  assert.equal(member.channel, "yayin");
  assert.equal(member.beforeMs + member.afterMs, CLIP_TOTAL_MS);
  assert.equal(member.ttlMs, LINK_TTL_MS);
});

test("everyone in chat can clip, including a name that is not assigned", () => {
  const anyName = decideClip({
    platform: "twitch",
    channel: "kanal",
    user: "herhangi_1",
    mode: "everyone",
    assignees: ["mod_efe"],
  });
  assert.equal(anyName.ok, true);
  assert.equal(anyName.user, "herhangi_1");
  assert.equal(anyName.mode, "everyone");
});

test("a clip still needs a connected channel and a real username", () => {
  assert.equal(
    decideClip({ platform: "kick", channel: null, user: "efe", mode: "everyone" }).code,
    "disconnected",
  );
  assert.equal(
    decideClip({ platform: "twitch", channel: "kanal", user: "  ", mode: "everyone" }).code,
    "empty",
  );
  assert.equal(
    decideClip({ platform: "kick", channel: "kanal", user: "kötü ad", mode: "everyone" }).code,
    "invalid",
  );
  assert.equal(
    decideClip({ platform: "youtube", channel: "kanal", user: "efe", mode: "everyone" }).code,
    "platform",
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  addAssignee,
  applyProviderCallback,
  connectAccount,
  disconnectAccount,
  emptyState,
  loadAccounts,
  MAX_ASSIGNEES,
  normalizeName,
  removeAssignee,
  saveAccounts,
  setClipMode,
} from "./accounts.js";
import { createDevOAuthProvider } from "./dev-oauth.js";

function memoryStorage() {
  const bag = new Map();
  return {
    getItem(key) {
      return bag.has(key) ? bag.get(key) : null;
    },
    setItem(key, value) {
      bag.set(key, String(value));
    },
  };
}

test("normalizeName folds case, strips @, and rejects anything else", () => {
  assert.deepEqual(normalizeName("  @Mod_Efe "), { ok: true, value: "mod_efe" });
  assert.equal(normalizeName("INCE").value, "ince");
  assert.equal(normalizeName("").ok, false);
  assert.equal(normalizeName("a").ok, false);
  assert.equal(normalizeName("a".repeat(26)).ok, false);
  assert.equal(normalizeName("ada efe").ok, false);
  assert.equal(normalizeName("ada-efe").ok, false);
  assert.equal(normalizeName("şule").ok, false);
  assert.equal(normalizeName(12).ok, false);
});

test("connect, assign, remove, and disconnect", () => {
  let state = emptyState();
  assert.equal(addAssignee(state, "kick", "efe").code, "disconnected");

  state = connectAccount(state, "kick", "@Yayin_Kick").state;
  assert.equal(state.kick.channel, "yayin_kick");
  assert.deepEqual(state.kick.assignees, []);

  state = addAssignee(state, "kick", "Mod_Efe").state;
  state = addAssignee(state, "kick", "mod_ada").state;
  assert.deepEqual(state.kick.assignees, ["mod_efe", "mod_ada"]);
  assert.equal(addAssignee(state, "kick", "@MOD_EFE").code, "duplicate");

  state = removeAssignee(state, "kick", "mod_efe");
  assert.deepEqual(state.kick.assignees, ["mod_ada"]);

  state = disconnectAccount(state, "kick");
  assert.equal(state.kick.channel, null);
  assert.deepEqual(state.kick.assignees, []);
});

test("reconnecting the same channel keeps assignees; a new channel clears them", () => {
  let state = connectAccount(emptyState(), "twitch", "yayin").state;
  state = addAssignee(state, "twitch", "nisa").state;
  state = setClipMode(state, "twitch", "everyone").state;
  state = connectAccount(state, "twitch", "@Yayin").state;
  assert.deepEqual(state.twitch.assignees, ["nisa"]);
  assert.equal(state.twitch.clipMode, "everyone");
  state = connectAccount(state, "twitch", "baska").state;
  assert.equal(state.twitch.channel, "baska");
  assert.deepEqual(state.twitch.assignees, []);
  assert.equal(state.twitch.clipMode, "assigned");
});

test("clip mode is specific people or everyone, and the assignee list stays", () => {
  let state = emptyState();
  assert.equal(state.kick.clipMode, "assigned");
  assert.equal(setClipMode(state, "kick", "everyone").code, "disconnected");

  state = connectAccount(state, "kick", "kanal").state;
  state = addAssignee(state, "kick", "efe").state;
  state = setClipMode(state, "kick", "everyone").state;
  assert.equal(state.kick.clipMode, "everyone");
  assert.deepEqual(state.kick.assignees, ["efe"]);
  assert.equal(setClipMode(state, "kick", "bus").code, "mode");

  state = setClipMode(state, "kick", "assigned").state;
  assert.equal(state.kick.clipMode, "assigned");
  assert.deepEqual(state.kick.assignees, ["efe"]);

  state = disconnectAccount(state, "kick");
  assert.equal(state.kick.clipMode, "assigned");
  assert.deepEqual(state.kick.assignees, []);
});

test("assignee list stops at the cap", () => {
  let state = connectAccount(emptyState(), "kick", "kanal").state;
  for (let i = 0; i < MAX_ASSIGNEES; i += 1) {
    state = addAssignee(state, "kick", `mod_${i}`).state;
  }
  assert.equal(state.kick.assignees.length, MAX_ASSIGNEES);
  assert.equal(addAssignee(state, "kick", "mod_extra").code, "limit");
});

test("localStorage round-trip keeps both platforms and drops corrupt rows", () => {
  const storage = memoryStorage();
  let state = connectAccount(emptyState(), "kick", "kick_kanal").state;
  state = addAssignee(state, "kick", "efe").state;
  state = connectAccount(state, "twitch", "twitch_kanal").state;
  state = addAssignee(state, "twitch", "ada").state;
  saveAccounts(storage, state);

  const loaded = loadAccounts(storage);
  assert.equal(loaded.kick.channel, "kick_kanal");
  assert.deepEqual(loaded.kick.assignees, ["efe"]);
  assert.equal(loaded.kick.clipMode, "assigned");
  assert.equal(loaded.twitch.channel, "twitch_kanal");
  assert.deepEqual(loaded.twitch.assignees, ["ada"]);

  storage.setItem("clipper.accounts.v1", "{");
  assert.deepEqual(loadAccounts(storage), emptyState());

  storage.setItem(
    "clipper.accounts.v1",
    JSON.stringify({
      kick: { channel: "ok_kanal", assignees: ["Efe", "efe", "kötü ad", ""], clipMode: "everyone" },
      twitch: { channel: "no spaces", assignees: ["ada"], clipMode: "nope" },
    }),
  );
  const sanitized = loadAccounts(storage);
  assert.equal(sanitized.kick.channel, "ok_kanal");
  assert.deepEqual(sanitized.kick.assignees, ["efe"]);
  assert.equal(sanitized.kick.clipMode, "everyone");
  assert.equal(sanitized.twitch.channel, null);
  assert.deepEqual(sanitized.twitch.assignees, []);
  assert.equal(sanitized.twitch.clipMode, "assigned");
});

test("dev stand-in ignores an OAuth query string", async () => {
  let asked = null;
  const provider = createDevOAuthProvider(async (platform) => {
    asked = platform;
    return platform === "kick" ? "  kanal  " : null;
  });
  const params = new URLSearchParams("oauth_platform=kick&oauth_channel=evil&code=secret&state=abc");
  const applied = applyProviderCallback(emptyState(), provider, params);
  assert.equal(applied.applied, false);
  assert.equal(applied.state.kick.channel, null);

  const authorized = await provider.authorize("kick");
  assert.equal(asked, "kick");
  assert.deepEqual(authorized, { channel: "kanal" });
  assert.equal(await provider.authorize("twitch"), null);
});

test("a future callback provider can connect without tokens", () => {
  const provider = {
    completeCallback(params) {
      if (params.get("oauth_state") !== "expected") return null;
      return { platform: params.get("oauth_platform"), channel: params.get("oauth_channel") };
    },
  };

  const missed = applyProviderCallback(
    emptyState(),
    provider,
    new URLSearchParams("oauth_platform=kick&oauth_channel=yayin&oauth_state=nope"),
  );
  assert.equal(missed.applied, false);

  let state = connectAccount(emptyState(), "kick", "yayin").state;
  state = addAssignee(state, "kick", "efe").state;
  const same = applyProviderCallback(
    state,
    provider,
    new URLSearchParams("oauth_platform=kick&oauth_channel=@Yayin&oauth_state=expected"),
  );
  assert.equal(same.applied, true);
  assert.deepEqual(same.state.kick.assignees, ["efe"]);
  assert.equal(JSON.stringify(same.state).includes("token"), false);
});

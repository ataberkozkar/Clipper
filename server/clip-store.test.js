import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LINK_TTL_MS, PANEL_TTL_MS } from "../src/clips.js";
import { createClipStore } from "./clip-store.js";

const assigned = {
  platform: "kick",
  channel: "yayin",
  user: "efe",
  mode: "assigned",
  assignees: ["efe"],
  ownerId: "42",
};

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "clipper-clips-"));
}

test("the site lifetime is 30 minutes when no shorter clock is injected", async () => {
  const directory = await tempDir();
  const store = createClipStore({
    directory,
    now: () => 1_700_000_000_000,
    createId: () => "abc123abc123abcd",
  });
  try {
    const created = await store.create(assigned);
    assert.equal(created.ok, true);
    assert.equal(created.url, "/clips/abc123abc123abcd");
    assert.equal(created.expiresAt - created.createdAt, LINK_TTL_MS);
    assert.equal(created.ttlMs, 30 * 60 * 1000);
    const found = await store.read(created.id);
    assert.match(found.body.toString("utf8"), /İndirme süresi: 30 dakika/);
    assert.match(found.body.toString("utf8"), /bu sitenin kendi adresinde/);
  } finally {
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a text buffer is not stored as the video", async () => {
  const directory = await tempDir();
  const store = createClipStore({ directory, createId: () => "abc123abc123abcd" });
  try {
    const saved = await store.saveVideo({
      ...assigned,
      bytes: Buffer.from("this is text, not a video\n"),
    });
    assert.equal(saved.ok, false);
    assert.equal(saved.code, "video");
    assert.deepEqual(await fs.readdir(directory), []);
  } finally {
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a refused command does not store a file", async () => {
  const directory = await tempDir();
  const store = createClipStore({ directory, createId: () => "abc123abc123abcd" });
  try {
    const denied = await store.create({ ...assigned, user: "kaya" });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, "denied");
    const names = await fs.readdir(directory);
    assert.deepEqual(names, []);
  } finally {
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a shorter test clock deletes the file without changing the product lifetime", async () => {
  const directory = await tempDir();
  let now = 1_700_000_000_000;
  const store = createClipStore({
    directory,
    ttlMs: 1_000,
    now: () => now,
    createId: () => "abc123abc123abcd",
  });
  try {
    const created = await store.create(assigned);
    assert.equal(created.expiresAt - created.createdAt, 1_000);
    assert.equal(LINK_TTL_MS, 30 * 60 * 1000);
    assert.ok(await store.read(created.id));

    now += 1_000;
    assert.equal(await store.read(created.id), null);
    await assert.rejects(fs.stat(path.join(directory, `${created.id}.txt`)));
    await assert.rejects(fs.stat(path.join(directory, `${created.id}.json`)));
  } finally {
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("the deletion timer removes the file on its own", async () => {
  const directory = await tempDir();
  const store = createClipStore({
    directory,
    ttlMs: 40,
    createId: () => "abc123abc123abcd",
  });
  try {
    const created = await store.create(assigned);
    assert.ok(await store.read(created.id));
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(await store.read(created.id), null);
    await assert.rejects(fs.stat(path.join(directory, `${created.id}.txt`)));
  } finally {
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

function tinyMp4() {
  const bytes = Buffer.alloc(20);
  bytes.writeUInt32BE(20, 0);
  bytes.write("ftyp", 4, "ascii");
  bytes.write("isom", 8, "ascii");
  return bytes;
}

test("a panel short lasts one day and a !clip file still lasts 30 minutes", async () => {
  const directory = await tempDir();
  let now = 1_700_000_000_000;
  let serial = 0;
  const store = createClipStore({
    directory,
    now: () => now,
    createId: () => {
      serial += 1;
      return `abc123abc123ab${serial.toString(16).padStart(2, "0")}`;
    },
  });
  const video = tinyMp4();
  try {
    const command = await store.saveVideo({ ...assigned, bytes: video });
    assert.equal(command.ok, true);
    assert.equal(command.expiresAt - command.createdAt, LINK_TTL_MS);
    assert.equal(LINK_TTL_MS, 30 * 60 * 1000);

    const panel = await store.savePanel({
      ownerId: "42",
      channel: "@Ada_Kick",
      bytes: video,
      score: 12.4,
      layout: "detected",
      layoutNote: "bulundu",
    });
    assert.equal(panel.ok, true);
    assert.equal(panel.channel, "ada_kick");
    assert.equal(panel.ownerId, "42");
    assert.equal(panel.score, 12);
    assert.equal(panel.expiresAt - panel.createdAt, PANEL_TTL_MS);
    assert.equal(PANEL_TTL_MS, 24 * 60 * 60 * 1000);
    assert.equal(panel.url, `/clips/${panel.id}`);

    const other = await store.savePanel({
      ownerId: 7,
      channel: "other_kick",
      bytes: video,
      score: 9,
    });
    assert.equal(other.ok, true);

    const listed = await store.listPanel("42");
    assert.deepEqual(listed.map((item) => item.id), [panel.id]);
    assert.equal(listed[0].url, `/clips/${panel.id}`);
    assert.equal(listed[0].score, 12);
    assert.equal("ownerId" in listed[0], false);
    assert.equal(JSON.stringify(listed).includes("other_kick"), false);

    const text = await store.savePanel({
      ownerId: "42",
      channel: "ada_kick",
      bytes: Buffer.from("this is text, not a video\n"),
    });
    assert.equal(text.ok, false);
    assert.equal(text.code, "video");

    const typed = await store.savePanel({ ownerId: "42", channel: "not a name", bytes: video });
    assert.equal(typed.ok, false);
    assert.equal(typed.code, "owner");

    now += LINK_TTL_MS;
    assert.equal(await store.read(command.id), null);
    const kept = await store.read(panel.id);
    assert.equal(kept.record.kind, "panel");
    assert.equal(kept.record.ownerId, "42");
    assert.equal(kept.body.subarray(4, 8).toString("ascii"), "ftyp");
    assert.equal((await store.listPanel(42)).length, 1);

    now += PANEL_TTL_MS - LINK_TTL_MS;
    assert.equal(await store.read(panel.id), null);
    assert.deepEqual(await store.listPanel("42"), []);
    await assert.rejects(fs.stat(path.join(directory, `${panel.id}.mp4`)));
    await assert.rejects(fs.stat(path.join(directory, `${panel.id}.json`)));
  } finally {
    store.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("recover deletes clips whose lifetime already passed", async () => {
  const directory = await tempDir();
  let now = 1_700_000_000_000;
  const first = createClipStore({
    directory,
    ttlMs: 5_000,
    now: () => now,
    createId: () => "abc123abc123abcd",
  });
  await first.create(assigned);
  first.close();

  now += 5_000;
  const second = createClipStore({
    directory,
    ttlMs: 5_000,
    now: () => now,
  });
  try {
    await second.recover();
    assert.equal(await second.read("abc123abc123abcd"), null);
    assert.deepEqual(await fs.readdir(directory), []);
  } finally {
    second.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LINK_TTL_MS } from "../src/clips.js";
import { createClipStore } from "./clip-store.js";

const assigned = {
  platform: "kick",
  channel: "yayin",
  user: "efe",
  mode: "assigned",
  assignees: ["efe"],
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

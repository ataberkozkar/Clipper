import assert from "node:assert/strict";
import test from "node:test";
import { PANEL_TTL_MS } from "./clips.js";
import { panelEntries } from "./panel.js";

const NOW = 1_700_000_000_000;

test("the panel keeps the signed-in user's shorts and drops everything else", () => {
  const id = "abc123abc123abcd";
  const entries = panelEntries([
    {
      id,
      url: `/clips/${id}`,
      score: 12.2,
      createdAt: NOW,
      expiresAt: NOW + PANEL_TTL_MS,
      channel: "ada_kick",
      ownerId: "42",
      access_token: "invented-token",
    },
    {
      id: "def456def456def4",
      url: "https://evil.example/clips/def456def456def4",
      score: 99,
      createdAt: NOW,
      expiresAt: NOW + PANEL_TTL_MS,
    },
    {
      id: "fed456fed456fed4",
      url: "/clips/fed456fed456fed4",
      score: 9,
      createdAt: NOW - PANEL_TTL_MS,
      expiresAt: NOW,
      channel: "typed_name",
    },
    {
      id: "not-an-id",
      url: "/clips/not-an-id",
      expiresAt: NOW + PANEL_TTL_MS,
    },
  ], NOW);

  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], {
    id,
    url: `/clips/${id}`,
    score: 12,
    createdAt: NOW,
    expiresAt: NOW + PANEL_TTL_MS,
    lifetime: "1 gün",
  });
  assert.equal(JSON.stringify(entries).includes("invented-token"), false);
  assert.equal(JSON.stringify(entries).includes("evil.example"), false);
  assert.equal(JSON.stringify(entries).includes("typed_name"), false);
  assert.equal(PANEL_TTL_MS, 24 * 60 * 60 * 1000);
});

test("a panel short disappears one day after it was created", () => {
  const id = "abc123abc123abcd";
  const video = {
    id,
    url: `/clips/${id}`,
    score: 8,
    createdAt: NOW,
    expiresAt: NOW + PANEL_TTL_MS,
  };
  assert.equal(panelEntries([video], NOW + PANEL_TTL_MS - 1).length, 1);
  assert.deepEqual(panelEntries([video], NOW + PANEL_TTL_MS), []);
});

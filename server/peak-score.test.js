import assert from "node:assert/strict";
import test from "node:test";
import {
  PEAK_COOLDOWN_MS,
  PEAK_LOOKBACK,
  PEAK_MIN_MESSAGES,
  PEAK_MIN_SCORE,
  PEAK_WINDOW_MS,
  createPeakScorer,
  messageScore,
} from "./peak-score.js";

const emote = (times) => ({
  emotes: [{ emote_id: "37226", positions: Array.from({ length: times }, (_, index) => ({ s: index, e: index })) }],
});

test("a message scores once and each emote scores extra", () => {
  assert.equal(messageScore({ content: "selam" }), 1);
  assert.equal(messageScore({ content: "vay", ...emote(1) }), 3);
  assert.equal(messageScore({ content: "vay", ...emote(2) }), 5);
  assert.equal(messageScore({ content: "[emote:37226:KEKW] oldu" }), 3);
  assert.equal(messageScore({ content: "[emote:37226:KEKW]", ...emote(1) }), 3);
  assert.equal(messageScore({ content: "   " }), 0);
  assert.equal(messageScore({ content: "berkanlol diye yazmak bağ değil" }), 1);
});

test("only the strongest burst of messages and emotes is a moment", () => {
  assert.equal(PEAK_MIN_MESSAGES, 4);
  assert.equal(PEAK_MIN_SCORE, 8);
  assert.equal(PEAK_WINDOW_MS, 15_000);
  assert.equal(PEAK_COOLDOWN_MS, 180_000);

  let now = 1_700_000_000_000;
  const scorer = createPeakScorer({ now: () => now });
  const plain = { content: "haha" };
  const hyped = { content: "vay", ...emote(1) };

  assert.equal(scorer.note(plain), null);
  assert.equal(scorer.note(plain), null);
  assert.equal(scorer.note(plain), null);
  assert.equal(scorer.note(hyped), null);

  now += PEAK_WINDOW_MS;
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);
  const peak = scorer.note(hyped);
  assert.equal(peak.score, 12);
  assert.equal(peak.messages, 4);
  assert.equal(peak.at, now);
  assert.equal(scorer.note(hyped), null);

  now += PEAK_COOLDOWN_MS;
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);

  now += PEAK_WINDOW_MS;
  const louder = { content: "vay", ...emote(2) };
  assert.equal(scorer.note(louder), null);
  assert.equal(scorer.note(louder), null);
  assert.equal(scorer.note(louder), null);
  const again = scorer.note(louder);
  assert.equal(again.score, 20);
  assert.ok(again.score > peak.score);

  now += (PEAK_LOOKBACK + 2) * PEAK_WINDOW_MS;
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);
  assert.equal(scorer.note(hyped), null);
  const fresh = scorer.note(hyped);
  assert.equal(fresh.score, 12);
  assert.equal(fresh.messages, 4);
});

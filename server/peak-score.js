/** One reaction window. A burst is the messages that land inside it. */
export const PEAK_WINDOW_MS = 15_000;

/** Earlier windows a burst has to beat. Twelve windows is three minutes. */
export const PEAK_LOOKBACK = 12;

/** A moment needs a burst, not a single line. */
export const PEAK_MIN_MESSAGES = 4;

/** Plain messages are 1. Each emote adds 2, so emote bursts pull ahead. */
export const PEAK_MIN_SCORE = 8;

/** One automatic Short at a time. The clip itself is 180 seconds. */
export const PEAK_COOLDOWN_MS = 180_000;

const MESSAGE_POINTS = 1;
const EMOTE_POINTS = 2;
const EMOTE_CAP = 20;

export function emoteCount(message) {
  const listed = Array.isArray(message?.emotes) ? message.emotes : null;
  if (listed) {
    let count = 0;
    for (const emote of listed) {
      if (!emote || typeof emote !== "object") continue;
      const positions = Array.isArray(emote.positions) ? emote.positions.length : 0;
      count += positions > 0 ? positions : 1;
      if (count >= EMOTE_CAP) return EMOTE_CAP;
    }
    return count;
  }
  const content = typeof message?.content === "string" ? message.content : "";
  const tags = content.match(/\[emote:\d+:[^\]]{1,40}\]/g);
  return tags ? Math.min(tags.length, EMOTE_CAP) : 0;
}

export function messageScore(message) {
  const emotes = emoteCount(message);
  const content = typeof message?.content === "string" ? message.content.trim() : "";
  if (!content && emotes === 0) return 0;
  return MESSAGE_POINTS + emotes * EMOTE_POINTS;
}

/**
 * Scores Kick chat as it arrives.
 * The window that is the strongest reaction in the lookback, and clears
 * the burst minimum, is the moment. A later window has to beat that score.
 */
export function createPeakScorer({
  now = () => Date.now(),
  windowMs = PEAK_WINDOW_MS,
  lookback = PEAK_LOOKBACK,
  minMessages = PEAK_MIN_MESSAGES,
  minScore = PEAK_MIN_SCORE,
  cooldownMs = PEAK_COOLDOWN_MS,
} = {}) {
  const buckets = new Map();
  let lastPeakBucket = null;
  let lastPeakAt = 0;

  function bucketOf(at) {
    return Math.floor(at / windowMs);
  }

  function row(index) {
    return buckets.get(index) || { score: 0, messages: 0 };
  }

  function prune(index) {
    const oldest = index - lookback - 1;
    for (const key of buckets.keys()) {
      if (key < oldest) buckets.delete(key);
    }
  }

  function note(message) {
    const at = now();
    const index = bucketOf(at);
    const points = messageScore(message);
    const current = row(index);
    const next = {
      score: current.score + points,
      messages: current.messages + (points > 0 ? 1 : 0),
    };
    buckets.set(index, next);
    prune(index);
    if (lastPeakAt && at - lastPeakAt < cooldownMs) return null;
    if (lastPeakBucket === index) return null;
    if (next.messages < minMessages || next.score < minScore) return null;
    for (let i = index - lookback; i < index; i += 1) {
      if (row(i).score >= next.score) return null;
    }
    lastPeakBucket = index;
    lastPeakAt = at;
    return { at, score: next.score, messages: next.messages };
  }

  return { note };
}

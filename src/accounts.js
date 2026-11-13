export const PLATFORMS = ["kick", "twitch"];

export const PLATFORM_LABELS = {
  kick: "Kick",
  twitch: "Twitch",
};

export const STORAGE_KEY = "clipper.accounts.v1";

export const MAX_ASSIGNEES = 30;

export const NAME_RULE = "2–25 karakter; harf, rakam veya alt çizgi.";

const NAME_PATTERN = /^[a-z0-9_]{2,25}$/;

const MESSAGES = {
  empty: "Bir ad yaz.",
  invalid: NAME_RULE,
  duplicate: "Bu kişi zaten listede.",
  disconnected: "Önce kanalı bağla.",
  limit: "En fazla 30 kişi eklenebilir.",
  platform: "Platform yok.",
};

function foldAscii(value) {
  return value.replace(/[A-Z]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 32));
}

export function normalizeName(raw) {
  if (typeof raw !== "string") return { ok: false, code: "invalid", message: MESSAGES.invalid };
  const value = foldAscii(raw.trim().replace(/^@+/, ""));
  if (!value) return { ok: false, code: "empty", message: MESSAGES.empty };
  if (!NAME_PATTERN.test(value)) return { ok: false, code: "invalid", message: MESSAGES.invalid };
  return { ok: true, value };
}

export function emptyState() {
  return {
    kick: { channel: null, assignees: [] },
    twitch: { channel: null, assignees: [] },
  };
}

export function sanitizeState(input) {
  const next = emptyState();
  if (!input || typeof input !== "object") return next;

  for (const platform of PLATFORMS) {
    const row = input[platform];
    if (!row || typeof row !== "object") continue;
    const channel = normalizeName(row.channel);
    if (!channel.ok) continue;

    const assignees = [];
    const seen = new Set();
    if (Array.isArray(row.assignees)) {
      for (const name of row.assignees) {
        const parsed = normalizeName(name);
        if (!parsed.ok || seen.has(parsed.value) || assignees.length >= MAX_ASSIGNEES) continue;
        seen.add(parsed.value);
        assignees.push(parsed.value);
      }
    }

    next[platform] = { channel: channel.value, assignees };
  }

  return next;
}

export function loadAccounts(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return sanitizeState(JSON.parse(raw));
  } catch {
    return emptyState();
  }
}

export function saveAccounts(storage, state) {
  storage.setItem(STORAGE_KEY, JSON.stringify(sanitizeState(state)));
}

function fail(state, code) {
  return { ok: false, code, message: MESSAGES[code], state };
}

export function connectAccount(state, platform, channel) {
  if (!PLATFORMS.includes(platform)) return fail(state, "platform");
  const parsed = normalizeName(channel);
  if (!parsed.ok) return fail(state, parsed.code);

  const previous = state[platform] ?? { channel: null, assignees: [] };
  const sameChannel = previous.channel === parsed.value;
  return {
    ok: true,
    channel: parsed.value,
    state: {
      ...state,
      [platform]: {
        channel: parsed.value,
        assignees: sameChannel ? [...(previous.assignees ?? [])] : [],
      },
    },
  };
}

export function disconnectAccount(state, platform) {
  if (!PLATFORMS.includes(platform)) return state;
  return {
    ...state,
    [platform]: { channel: null, assignees: [] },
  };
}

export function addAssignee(state, platform, name) {
  if (!PLATFORMS.includes(platform)) return fail(state, "platform");
  const account = state[platform];
  if (!account?.channel) return fail(state, "disconnected");

  const parsed = normalizeName(name);
  if (!parsed.ok) return fail(state, parsed.code);
  if (account.assignees.includes(parsed.value)) return fail(state, "duplicate");
  if (account.assignees.length >= MAX_ASSIGNEES) return fail(state, "limit");

  return {
    ok: true,
    name: parsed.value,
    state: {
      ...state,
      [platform]: {
        channel: account.channel,
        assignees: [...account.assignees, parsed.value],
      },
    },
  };
}

export function removeAssignee(state, platform, name) {
  if (!PLATFORMS.includes(platform)) return state;
  const account = state[platform];
  const parsed = normalizeName(name);
  if (!parsed.ok) return state;
  return {
    ...state,
    [platform]: {
      channel: account.channel,
      assignees: account.assignees.filter((item) => item !== parsed.value),
    },
  };
}

/**
 * Applies a provider callback to account state.
 * The provider must already have verified the OAuth visit. This function
 * only accepts a platform id and a channel name — never a token.
 */
export function applyProviderCallback(state, provider, params) {
  let result = null;
  try {
    result = provider.completeCallback(params);
  } catch {
    return { state, applied: false };
  }

  if (!result || typeof result !== "object") return { state, applied: false };
  const connected = connectAccount(state, result.platform, result.channel);
  if (!connected.ok) return { state, applied: false };
  return {
    state: connected.state,
    applied: true,
    platform: result.platform,
    channel: connected.channel,
  };
}

import { emptyState, PLATFORM_LABELS, sanitizeState } from "./accounts.js";

export const NEEDS_GOOGLE = "Önce Google ile giriş yap";

const UNCONFIGURED = {
  google: "Google girişi henüz yapılandırılmadı",
  kick: "Kick girişi henüz yapılandırılmadı",
  twitch: "Twitch girişi henüz yapılandırılmadı",
};

const READY = {
  google: "Google ile giriş yap",
  kick: "Kick ile bağlan",
  twitch: "Twitch ile bağlan",
};

const RETURN_ERRORS = new Set(["denied", "state", "profile", "exchange", "google", "unconfigured"]);

const ERROR_TEXT = {
  denied: "Giriş iptal edildi. Kanal bağlanmadı.",
  state: "Giriş doğrulanamadı. Yeniden dene.",
  profile: "Profil okunamadı. Kanal bağlanmadı.",
  exchange: "Giriş tamamlanamadı. Kanal bağlanmadı.",
  google: "Önce Google ile giriş yap.",
  unconfigured: "Bu giriş henüz yapılandırılmadı.",
};

export function unconfiguredLabel(platform) {
  return UNCONFIGURED[platform] || "Giriş henüz yapılandırılmadı";
}

export function cleanText(value, max = 120) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max);
}

/**
 * What the connect button does.
 * Kick signs in on its own. An unconfigured platform never starts a login
 * and never yields a channel.
 */
export function connectControl(platform, { configured = false, signedIn = false } = {}) {
  if (!configured) {
    return { disabled: true, state: "unconfigured", text: unconfiguredLabel(platform) };
  }
  if (platform === "kick") {
    return {
      disabled: false,
      state: "ready",
      text: signedIn ? READY.kick : "Kick ile giriş yap",
    };
  }
  if (platform !== "google" && !signedIn) {
    return { disabled: true, state: "needs-google", text: NEEDS_GOOGLE };
  }
  return { disabled: false, state: "ready", text: READY[platform] || "Bağlan" };
}

export function offlineCopy(platform, control) {
  const label = PLATFORM_LABELS[platform] || "Platform";
  if (control.state === "unconfigured") {
    if (platform === "google") return "Google girişi henüz yapılandırılmadı. Hesap açılmaz.";
    return `${unconfiguredLabel(platform)}. Kanal bağlanmaz.`;
  }
  if (control.state === "needs-google") {
    return "Önce Google ile giriş yap. Kanal adı yazmak bağlantı sayılmaz.";
  }
  if (platform === "google") {
    return "Google isteğe bağlı. Kick girişi kanalı kendi başına bağlar.";
  }
  return `${label} hesabınla giriş yap. Kanal, ${label} profilinden gelir.`;
}

/**
 * The page model. A channel counts only inside accounts, and only when the
 * server says this browser is signed in with Google or with Kick. A sibling
 * channel, token, or typed name is ignored.
 */
export function viewModel(payload) {
  const safe = payload && typeof payload === "object" ? payload : {};
  const name = cleanText(safe.google?.name);
  const email = cleanText(safe.google?.email, 254);
  const googleOn = Boolean(safe.signedIn && safe.google && (name || email));
  const providers = {
    google: { configured: Boolean(safe.providers?.google?.configured) },
    kick: { configured: Boolean(safe.providers?.kick?.configured) },
    twitch: { configured: Boolean(safe.providers?.twitch?.configured) },
  };
  const accounts = sanitizeState(safe.accounts);
  const kickOn = Boolean(safe.signedIn && accounts.kick.channel);
  const signedIn = googleOn || kickOn;
  return {
    signedIn,
    google: googleOn ? { name, email } : null,
    providers,
    accounts: signedIn ? accounts : emptyState(),
  };
}

export function unconfiguredView() {
  return viewModel({
    signedIn: false,
    providers: {
      google: { configured: false },
      kick: { configured: false },
      twitch: { configured: false },
    },
    accounts: emptyState(),
  });
}

/** OAuth return hints. Provider error strings and channel query params are not copied. */
export function readReturn(params) {
  const errorRaw = params.get("auth_error");
  const linkedRaw = params.get("auth_linked");
  const linked = linkedRaw === "google" || linkedRaw === "kick" || linkedRaw === "twitch" ? linkedRaw : null;
  let error = null;
  if (errorRaw) error = RETURN_ERRORS.has(errorRaw) ? errorRaw : "exchange";
  return { linked: error ? null : linked, error };
}

export function authErrorMessage(code) {
  return ERROR_TEXT[code] || ERROR_TEXT.exchange;
}

/** Account edits. A channel field is never forwarded; connection is not an edit. */
export function accountRequest(body) {
  const source = body && typeof body === "object" ? body : {};
  const op = source.op;
  if (op !== "add" && op !== "remove" && op !== "mode" && op !== "disconnect") return {};
  if (source.platform !== "kick" && source.platform !== "twitch") return {};
  const next = { op, platform: source.platform };
  if ((op === "add" || op === "remove") && typeof source.name === "string") next.name = source.name;
  if (op === "mode" && (source.mode === "assigned" || source.mode === "everyone")) next.mode = source.mode;
  return next;
}

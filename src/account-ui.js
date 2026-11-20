import { emptyState, PLATFORM_LABELS, STORAGE_KEY } from "./accounts.js";
import {
  accountRequest,
  authErrorMessage,
  connectControl,
  offlineCopy,
  readReturn,
  unconfiguredView,
  viewModel,
} from "./auth-client.js";
import { panelEntries } from "./panel.js";

const RETURN_KEYS = ["auth_linked", "auth_error", "code", "state", "oauth_platform", "oauth_channel", "oauth_state"];

function apiUrl(path) {
  const base = import.meta.env.BASE_URL || "/";
  return new URL(path, window.location.origin + base).href;
}

function forgetTypedChannel() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // A typed name stored earlier is not read.
  }
}

function stripReturnParams() {
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of RETURN_KEYS) {
    if (!url.searchParams.has(key)) continue;
    url.searchParams.delete(key);
    changed = true;
  }
  if (!changed) return;
  const hash = url.hash || "#hesaplar";
  window.history.replaceState(null, "", `${url.pathname}${url.search}${hash}`);
}

export function createDialogController(dialog) {
  const form = dialog.querySelector("form");
  const kicker = dialog.querySelector("[data-dialog-kicker]");
  const title = dialog.querySelector("#link-dialog-title");
  const body = dialog.querySelector("#link-dialog-body");
  const cancelBtn = dialog.querySelector("[data-cancel]");
  const confirmBtn = dialog.querySelector("[data-confirm]");
  let pending = null;

  function settle(value) {
    if (!pending) return;
    const resolve = pending.resolve;
    pending = null;
    if (dialog.open) dialog.close();
    resolve(value);
  }

  dialog.addEventListener("close", () => {
    if (!pending) return;
    const resolve = pending.resolve;
    pending = null;
    resolve(false);
  });

  cancelBtn.addEventListener("click", () => {
    if (dialog.open) dialog.close();
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && dialog.open) dialog.close();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!pending) return;
    settle(true);
  });

  function open(fill) {
    if (pending || dialog.open) return Promise.resolve(false);
    return new Promise((resolve) => {
      pending = { resolve };
      fill();
      dialog.showModal();
      cancelBtn.focus();
    });
  }

  return {
    confirmDisconnect(platform, channel) {
      const label = PLATFORM_LABELS[platform] ?? "Kanal";
      return open(() => {
        kicker.textContent = "Bağlantı";
        title.textContent = `${label} bağlantısını kes`;
        body.textContent = `${channel} silinir. Bu sohbet için atanan kişiler de silinir.`;
        confirmBtn.textContent = "Bağlantıyı kes";
      });
    },
    confirmLogout(label) {
      return open(() => {
        kicker.textContent = "Hesap";
        title.textContent = "Çıkış yap";
        body.textContent = `${label} oturumu kapanır. Kick bağlantısı bu oturumdan silinir.`;
        confirmBtn.textContent = "Çıkış yap";
      });
    },
  };
}

function focusVisible(getElement) {
  const attempt = () => {
    const element = getElement();
    if (!element || element.hidden) return false;
    element.focus();
    return document.activeElement === element;
  };
  if (attempt()) return;
  window.requestAnimationFrame(() => {
    if (attempt()) return;
    window.setTimeout(attempt, 40);
  });
}

function assigneeItem(name) {
  const item = document.createElement("li");
  const label = document.createElement("span");
  label.className = "assignee-name";
  label.textContent = name;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-btn";
  button.dataset.remove = name;
  button.textContent = "Kaldır";
  button.setAttribute("aria-label", `${name} kişisini kaldır`);
  item.append(label, button);
  return item;
}

function panelItem(entry) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = entry.url;
  link.textContent = "Short’u aç";
  const meta = document.createElement("span");
  meta.textContent = `Yoğunluk ${entry.score}. 1 gün sonra silinir.`;
  item.append(link, meta);
  return item;
}

function setConnectButton(button, platform, view) {
  const control = connectControl(platform, {
    configured: Boolean(view.providers?.[platform]?.configured),
    signedIn: Boolean(view.signedIn),
  });
  button.textContent = control.text;
  button.disabled = control.disabled;
  button.dataset.connectState = control.state;
  button.classList.toggle("btn-signal", !control.disabled);
  return control;
}

/**
 * Google sign-in, then Kick and Twitch OAuth.
 * The channel comes from the session the server built from the provider profile.
 * This module never asks for a channel name and never writes one into storage.
 */
export function setupAccountLinking({ section, dialog, live, fetchImpl = globalThis.fetch }) {
  if (!section) return { getState: () => emptyState() };

  forgetTypedChannel();
  const prompts = dialog ? createDialogController(dialog) : null;
  let view = unconfiguredView();
  let busy = false;
  const cardErrors = { kick: "", twitch: "" };
  const banner = section.querySelector("[data-auth-banner]");
  const googleCard = section.querySelector("[data-google]");
  const cards = Object.fromEntries(
    [...section.querySelectorAll("[data-platform]")].map((card) => [card.dataset.platform, card]),
  );

  function announce(message) {
    if (!live) return;
    live.textContent = "";
    window.setTimeout(() => {
      live.textContent = message;
    }, 30);
  }

  function showBanner(message) {
    if (!banner) return;
    banner.hidden = !message;
    banner.textContent = message || "";
  }

  function renderPanel(entries) {
    const panel = section.querySelector("[data-panel]");
    if (!panel) return;
    const connected = Boolean(view.accounts?.kick?.channel);
    const rows = connected && Array.isArray(entries) ? entries : [];
    panel.hidden = !connected;
    const list = panel.querySelector("[data-panel-list]");
    const empty = panel.querySelector("[data-panel-empty]");
    if (empty) empty.hidden = rows.length > 0;
    if (list) list.replaceChildren(...rows.map(panelItem));
  }

  function render() {
    const signedIn = Boolean(view.signedIn);
    const googleOn = Boolean(view.google);
    section.dataset.signedIn = signedIn ? "true" : "false";
    section.dataset.auth = "ready";
    section.removeAttribute("aria-busy");

    if (googleCard) {
      googleCard.dataset.signedIn = googleOn ? "true" : "false";
      googleCard.querySelector("[data-google-pill]").classList.toggle("is-on", googleOn);
      googleCard.querySelector("[data-google-pill-text]").textContent = googleOn ? "giriş yapıldı" : "oturum yok";
      const offline = googleCard.querySelector("[data-google-offline]");
      offline.hidden = googleOn;
      const googleControl = setConnectButton(googleCard.querySelector("[data-google-connect]"), "google", view);
      if (!googleOn) offline.textContent = offlineCopy("google", googleControl);
      const line = googleCard.querySelector("[data-google-line]");
      line.hidden = !googleOn;
      googleCard.querySelector("[data-google-name]").textContent = view.google?.name || "";
      const email = googleCard.querySelector("[data-google-email]");
      const emailText = view.google?.email || "";
      email.hidden = !googleOn || !emailText;
      email.textContent = emailText;
      googleCard.querySelector("[data-google-connect]").hidden = googleOn;
      googleCard.querySelector("[data-google-logout]").hidden = !googleOn;
    }

    for (const [platform, card] of Object.entries(cards)) {
      const account = view.accounts?.[platform] ?? { channel: null, assignees: [], clipMode: "assigned" };
      const connected = Boolean(account.channel);
      card.dataset.connected = connected ? "true" : "false";
      if (connected) card.dataset.channel = account.channel;
      else delete card.dataset.channel;

      card.querySelector("[data-pill]").classList.toggle("is-on", connected);
      card.querySelector("[data-pill-text]").textContent = connected ? "bağlı" : "bağlı değil";
      const offline = card.querySelector("[data-offline]");
      offline.hidden = connected;
      const control = setConnectButton(card.querySelector("[data-connect]"), platform, view);
      if (!connected) offline.textContent = offlineCopy(platform, control);
      card.querySelector("[data-channel-line]").hidden = !connected;
      card.querySelector("[data-channel-name]").textContent = account.channel ?? "";
      const source = card.querySelector("[data-channel-source]");
      if (source) {
        source.hidden = !connected;
        source.textContent = `${PLATFORM_LABELS[platform]} oturumundan`;
      }
      card.querySelector("[data-connect]").hidden = connected;
      card.querySelector("[data-disconnect]").hidden = !connected;
      card.querySelector("[data-assignee-form]").hidden = !connected;

      const mode = account.clipMode === "everyone" ? "everyone" : "assigned";
      if (connected) card.dataset.clipMode = mode;
      else delete card.dataset.clipMode;
      const modeChoice = card.querySelector("[data-mode-choice]");
      if (modeChoice) modeChoice.hidden = !connected;
      for (const input of card.querySelectorAll("[data-clip-mode]")) {
        input.checked = input.value === mode;
      }
      const editor = card.querySelector("[data-assignee-editor]");
      if (editor) editor.hidden = !connected || mode !== "assigned";
      const everyoneNote = card.querySelector("[data-everyone-note]");
      if (everyoneNote) everyoneNote.hidden = !connected || mode !== "everyone";

      card.querySelector("[data-list]").replaceChildren(
        ...account.assignees.map((name) => assigneeItem(name)),
      );
      card.querySelector("[data-empty]").hidden = account.assignees.length > 0;
      card.querySelector("[data-error]").textContent = cardErrors[platform] ?? "";
    }
    if (!view.accounts?.kick?.channel) renderPanel([]);
  }

  async function readSession() {
    const response = await fetchImpl(apiUrl("api/auth/session"), {
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
    });
    const payload = await response.json();
    if (!response.ok || !payload?.ok) return unconfiguredView();
    return viewModel(payload);
  }

  async function readPanel() {
    const response = await fetchImpl(apiUrl("api/panel"), {
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
    });
    const payload = await response.json();
    if (!response.ok || !payload?.ok) return [];
    return panelEntries(payload.videos);
  }

  async function refresh() {
    try {
      view = await readSession();
    } catch {
      view = unconfiguredView();
    }
    render();
    let entries = [];
    if (view.accounts?.kick?.channel) {
      try {
        entries = await readPanel();
      } catch {
        entries = [];
      }
    }
    renderPanel(entries);
    return view;
  }

  async function postAccount(body) {
    const sent = accountRequest(body);
    if (!sent.op || !sent.platform) {
      return { ok: false, message: "Bu işlem yok." };
    }
    const response = await fetchImpl(apiUrl("api/auth/account"), {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(sent),
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (response.status === 401) {
      await refresh();
      return { ok: false, message: payload?.message || "Önce Kick ile giriş yap." };
    }
    if (!response.ok || !payload?.ok) {
      return { ok: false, message: payload?.message || "Kayıt yazılamadı." };
    }
    view = viewModel(payload);
    render();
    return { ok: true };
  }

  function showError(platform, message) {
    cardErrors[platform] = message;
    const error = cards[platform]?.querySelector("[data-error]");
    if (error) error.textContent = message;
  }

  section.addEventListener("click", (event) => {
    const googleConnect = event.target.closest("[data-google-connect]");
    if (googleConnect && section.contains(googleConnect)) {
      onConnect("google");
      return;
    }
    const googleLogout = event.target.closest("[data-google-logout]");
    if (googleLogout && section.contains(googleLogout)) {
      onLogout();
      return;
    }
    const connect = event.target.closest("[data-connect]");
    if (connect && section.contains(connect)) {
      onConnect(connect.closest("[data-platform]").dataset.platform);
      return;
    }
    const disconnect = event.target.closest("[data-disconnect]");
    if (disconnect && section.contains(disconnect)) {
      onDisconnect(disconnect.closest("[data-platform]").dataset.platform);
      return;
    }
    const remove = event.target.closest("[data-remove]");
    if (remove && section.contains(remove)) {
      onRemove(remove.closest("[data-platform]").dataset.platform, remove.dataset.remove, remove);
    }
  });

  section.addEventListener("submit", (event) => {
    const form = event.target.closest?.("[data-assignee-form]");
    if (!form || !section.contains(form)) return;
    event.preventDefault();
    onAdd(form.closest("[data-platform]").dataset.platform, form);
  });

  section.addEventListener("change", (event) => {
    const input = event.target.closest?.("[data-clip-mode]");
    if (!input || !section.contains(input)) return;
    const platform = input.closest("[data-platform]")?.dataset.platform;
    if (!platform) return;
    onMode(platform, input.value);
  });

  section.addEventListener("input", (event) => {
    const input = event.target.closest?.("[data-assignee-input]");
    if (!input || !section.contains(input)) return;
    const platform = input.closest("[data-platform]").dataset.platform;
    if (!cardErrors[platform]) return;
    showError(platform, "");
  });

  function onConnect(platform) {
    const control = connectControl(platform, {
      configured: Boolean(view.providers?.[platform]?.configured),
      signedIn: Boolean(view.signedIn),
    });
    if (control.disabled || control.state !== "ready") return;
    const path = platform === "kick" ? "oauth/kick" : `api/auth/${platform}/start`;
    window.location.assign(apiUrl(path));
  }

  async function onLogout() {
    if (busy || !view.signedIn || !prompts) return;
    const label = view.google?.name || view.google?.email || "Google";
    const confirmed = await prompts.confirmLogout(label);
    if (!confirmed) return;
    busy = true;
    try {
      const response = await fetchImpl(apiUrl("api/auth/logout"), {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) {
        showBanner(payload?.message || "Çıkış yapılamadı.");
        return;
      }
      view = viewModel(payload);
      cardErrors.kick = "";
      cardErrors.twitch = "";
      render();
      announce("Google oturumu kapatıldı.");
      focusVisible(() => googleCard?.querySelector("[data-google-connect]"));
    } catch {
      showBanner("Sunucuya ulaşılamadı. Oturum açık kaldı.");
    } finally {
      busy = false;
    }
  }

  async function onDisconnect(platform) {
    const channel = view.accounts?.[platform]?.channel;
    if (!channel || busy || !prompts) return;
    const confirmed = await prompts.confirmDisconnect(platform, channel);
    if (!confirmed) return;
    busy = true;
    cardErrors[platform] = "";
    try {
      const result = await postAccount({ op: "disconnect", platform });
      if (!result.ok) {
        showError(platform, result.message);
        return;
      }
      announce(`${PLATFORM_LABELS[platform]} bağlantısı kesildi.`);
      focusVisible(() => cards[platform].querySelector("[data-connect]"));
    } catch {
      showError(platform, "Sunucuya ulaşılamadı.");
    } finally {
      busy = false;
    }
  }

  async function onAdd(platform, form) {
    if (busy) return;
    const input = form.querySelector("[data-assignee-input]");
    if (!input.value.trim()) {
      showError(platform, "Kullanıcı adını yaz.");
      input.focus();
      return;
    }
    busy = true;
    cardErrors[platform] = "";
    try {
      const result = await postAccount({ op: "add", platform, name: input.value });
      if (!result.ok) {
        showError(platform, result.message);
        input.focus();
        return;
      }
      input.value = "";
      const names = view.accounts[platform]?.assignees ?? [];
      announce(`${PLATFORM_LABELS[platform]} listesine ${names[names.length - 1] || "kişi"} eklendi.`);
      input.focus();
    } catch {
      showError(platform, "Sunucuya ulaşılamadı.");
    } finally {
      busy = false;
    }
  }

  async function onRemove(platform, name, button) {
    if (busy) return;
    const items = [...button.closest("[data-list]").querySelectorAll("[data-remove]")];
    const index = items.indexOf(button);
    busy = true;
    try {
      const result = await postAccount({ op: "remove", platform, name });
      if (!result.ok) {
        showError(platform, result.message);
        return;
      }
      cardErrors[platform] = "";
      announce(`${PLATFORM_LABELS[platform]} listesinden ${name} kaldırıldı.`);
      const next = cards[platform].querySelectorAll("[data-remove]");
      if (next.length) next[Math.min(index, next.length - 1)].focus();
      else cards[platform].querySelector("[data-assignee-input]")?.focus();
    } catch {
      showError(platform, "Sunucuya ulaşılamadı.");
    } finally {
      busy = false;
    }
  }

  async function onMode(platform, mode) {
    if (busy) return;
    busy = true;
    try {
      const result = await postAccount({ op: "mode", platform, mode });
      if (!result.ok) {
        showError(platform, result.message);
        render();
        return;
      }
      cardErrors[platform] = "";
      const modeLabel = view.accounts[platform]?.clipMode === "everyone" ? "sohbetteki herkes" : "belirli kişiler";
      announce(`${PLATFORM_LABELS[platform]} için !clip: ${modeLabel}.`);
    } catch {
      showError(platform, "Sunucuya ulaşılamadı.");
      render();
    } finally {
      busy = false;
    }
  }

  const returned = readReturn(new URLSearchParams(window.location.search));
  refresh().then(() => {
    if (returned.error) showBanner(authErrorMessage(returned.error));
    else if (returned.linked === "google" && view.signedIn) {
      announce(`Google ile giriş yapıldı. ${view.google.name || view.google.email}.`);
    } else if (
      (returned.linked === "kick" || returned.linked === "twitch")
      && view.accounts[returned.linked]?.channel
    ) {
      announce(`${PLATFORM_LABELS[returned.linked]} bağlandı. Kanal: ${view.accounts[returned.linked].channel}.`);
    } else if (returned.linked === "kick" || returned.linked === "twitch") {
      showBanner("Profil okunamadı. Kanal bağlanmadı.");
    }
    stripReturnParams();
  });

  return {
    getState() {
      return view.accounts;
    },
  };
}

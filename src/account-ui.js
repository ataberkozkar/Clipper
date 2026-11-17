import {
  addAssignee,
  applyProviderCallback,
  connectAccount,
  disconnectAccount,
  emptyState,
  loadAccounts,
  normalizeName,
  PLATFORM_LABELS,
  removeAssignee,
  saveAccounts,
  setClipMode,
} from "./accounts.js";
import { createDevOAuthProvider } from "./dev-oauth.js";

const OAUTH_QUERY_KEYS = ["oauth_platform", "oauth_channel", "oauth_state", "code", "state"];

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

function openStorage(given) {
  if (given) return { storage: given, persistError: false };
  try {
    return { storage: window.localStorage, persistError: false };
  } catch {
    return { storage: memoryStorage(), persistError: true };
  }
}

function stripOAuthSearch() {
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of OAUTH_QUERY_KEYS) {
    if (!url.searchParams.has(key)) continue;
    url.searchParams.delete(key);
    changed = true;
  }
  if (!changed) return;
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

export function createDialogController(dialog) {
  const form = dialog.querySelector("form");
  const kicker = dialog.querySelector("[data-dialog-kicker]");
  const title = dialog.querySelector("#link-dialog-title");
  const body = dialog.querySelector("#link-dialog-body");
  const field = dialog.querySelector("[data-channel-field]");
  const input = dialog.querySelector("#link-channel");
  const error = dialog.querySelector("[data-dialog-error]");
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
    const cancelValue = pending.cancelValue;
    pending = null;
    resolve(cancelValue);
  });

  cancelBtn.addEventListener("click", () => {
    if (dialog.open) dialog.close();
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && dialog.open) dialog.close();
  });

  input.addEventListener("input", () => {
    error.textContent = "";
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!pending) return;
    if (pending.mode === "disconnect") {
      settle(true);
      return;
    }
    if (!input.value.trim()) {
      error.textContent = "Kanal adını yaz.";
      input.focus();
      return;
    }
    const parsed = normalizeName(input.value);
    if (!parsed.ok) {
      error.textContent = parsed.message;
      input.focus();
      return;
    }
    settle(parsed.value);
  });

  function open(mode, fill) {
    if (pending || dialog.open) {
      return Promise.resolve(mode === "disconnect" ? false : null);
    }
    return new Promise((resolve) => {
      pending = {
        resolve,
        mode,
        cancelValue: mode === "disconnect" ? false : null,
      };
      error.textContent = "";
      fill();
      dialog.showModal();
      (mode === "connect" ? input : cancelBtn).focus();
    });
  }

  return {
    requestChannel(platform) {
      const label = PLATFORM_LABELS[platform] ?? "Kanal";
      return open("connect", () => {
        kicker.textContent = "Geliştirme bağlantısı";
        title.textContent = `${label} kanalını bağla`;
        body.textContent =
          `${label} oturumu açılmaz. Kanal adını yaz; bağlı kanal olarak bu tarayıcıda saklanır.`;
        field.hidden = false;
        input.value = "";
        confirmBtn.textContent = "Bağla";
        confirmBtn.className = "btn btn-signal";
      });
    },
    confirmDisconnect(platform, channel) {
      const label = PLATFORM_LABELS[platform] ?? "Kanal";
      return open("disconnect", () => {
        kicker.textContent = "Bağlantı";
        title.textContent = `${label} bağlantısını kes`;
        body.textContent = `${channel} silinir. Bu sohbet için atanan kişiler de silinir.`;
        field.hidden = true;
        confirmBtn.textContent = "Bağlantıyı kes";
        confirmBtn.className = "btn btn-ink";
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

/**
 * Mounts Kick and Twitch linking.
 * `createProvider(requestChannel)` is the OAuth seam. Pass a real callback
 * provider here when Kick and Twitch OAuth exist; the default is the local stand-in.
 */
export function setupAccountLinking({
  section,
  dialog,
  live,
  storage: givenStorage,
  createProvider = (requestChannel) => createDevOAuthProvider(requestChannel),
}) {
  if (!section || !dialog) return { getState: () => emptyState() };

  const prompts = createDialogController(dialog);
  const provider = createProvider((platform) => prompts.requestChannel(platform));
  const { storage, persistError: storageUnavailable } = openStorage(givenStorage);
  let persistError = storageUnavailable;
  let state = loadAccounts(storage);
  const cardErrors = { kick: "", twitch: "" };

  const callback = applyProviderCallback(
    state,
    provider,
    new URLSearchParams(window.location.search),
  );
  if (callback.applied) {
    state = callback.state;
    try {
      saveAccounts(storage, state);
    } catch {
      persistError = true;
    }
    stripOAuthSearch();
  }

  const cards = Object.fromEntries(
    [...section.querySelectorAll("[data-platform]")].map((card) => [card.dataset.platform, card]),
  );
  const warning = section.querySelector("[data-persist-warning]");

  function announce(message) {
    if (!live) return;
    live.textContent = "";
    window.setTimeout(() => {
      live.textContent = message;
    }, 30);
  }

  function render() {
    for (const [platform, card] of Object.entries(cards)) {
      const account = state[platform] ?? { channel: null, assignees: [] };
      const connected = Boolean(account.channel);
      card.dataset.connected = connected ? "true" : "false";
      if (connected) card.dataset.channel = account.channel;
      else delete card.dataset.channel;
      card.dataset.assignees = account.assignees.join(",");

      card.querySelector("[data-pill]").classList.toggle("is-on", connected);
      card.querySelector("[data-pill-text]").textContent = connected ? "bağlı" : "bağlı değil";
      card.querySelector("[data-offline]").hidden = connected;
      card.querySelector("[data-channel-line]").hidden = !connected;
      card.querySelector("[data-channel-name]").textContent = account.channel ?? "";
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
    if (warning) warning.hidden = !persistError;
  }

  function persist() {
    try {
      saveAccounts(storage, state);
    } catch {
      persistError = true;
    }
    render();
  }

  function showError(platform, message) {
    cardErrors[platform] = message;
    cards[platform].querySelector("[data-error]").textContent = message;
  }

  async function onConnect(platform) {
    let result = null;
    try {
      result = await provider.authorize(platform);
    } catch {
      announce("Bağlantı tamamlanamadı.");
      return;
    }
    if (!result?.channel) return;

    const applied = connectAccount(state, platform, result.channel);
    if (!applied.ok) {
      announce(applied.message);
      return;
    }
    state = applied.state;
    cardErrors[platform] = "";
    persist();
    announce(`${PLATFORM_LABELS[platform]} bağlandı. Kanal: ${applied.channel}.`);
    focusVisible(() => cards[platform].querySelector("[data-assignee-input]"));
  }

  async function onDisconnect(platform) {
    const channel = state[platform]?.channel;
    if (!channel) return;
    const confirmed = await prompts.confirmDisconnect(platform, channel);
    if (!confirmed) return;
    state = disconnectAccount(state, platform);
    cardErrors[platform] = "";
    persist();
    announce(`${PLATFORM_LABELS[platform]} bağlantısı kesildi.`);
    focusVisible(() => cards[platform].querySelector("[data-connect]"));
  }

  function onAdd(platform, form) {
    const input = form.querySelector("[data-assignee-input]");
    if (!input.value.trim()) {
      showError(platform, "Kullanıcı adını yaz.");
      input.focus();
      return;
    }
    const result = addAssignee(state, platform, input.value);
    if (!result.ok) {
      showError(platform, result.message);
      input.focus();
      return;
    }
    state = result.state;
    input.value = "";
    cardErrors[platform] = "";
    persist();
    announce(`${PLATFORM_LABELS[platform]} listesine ${result.name} eklendi.`);
    input.focus();
  }

  function onRemove(platform, name, button) {
    const items = [...button.closest("[data-list]").querySelectorAll("[data-remove]")];
    const index = items.indexOf(button);
    state = removeAssignee(state, platform, name);
    cardErrors[platform] = "";
    persist();
    announce(`${PLATFORM_LABELS[platform]} listesinden ${name} kaldırıldı.`);
    const next = cards[platform].querySelectorAll("[data-remove]");
    if (next.length) next[Math.min(index, next.length - 1)].focus();
    else cards[platform].querySelector("[data-assignee-input]")?.focus();
  }

  section.addEventListener("change", (event) => {
    const input = event.target.closest?.("[data-clip-mode]");
    if (!input || !section.contains(input)) return;
    const platform = input.closest("[data-platform]")?.dataset.platform;
    if (!platform) return;
    const result = setClipMode(state, platform, input.value);
    if (!result.ok) {
      showError(platform, result.message);
      render();
      return;
    }
    state = result.state;
    cardErrors[platform] = "";
    persist();
    const modeLabel = result.mode === "everyone" ? "sohbetteki herkes" : "belirli kişiler";
    announce(`${PLATFORM_LABELS[platform]} için !clip: ${modeLabel}.`);
  });

  section.addEventListener("click", (event) => {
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

  section.addEventListener("input", (event) => {
    const input = event.target.closest?.("[data-assignee-input]");
    if (!input || !section.contains(input)) return;
    const platform = input.closest("[data-platform]").dataset.platform;
    if (!cardErrors[platform]) return;
    showError(platform, "");
  });

  for (const input of section.querySelectorAll("[data-assignee-input]")) input.value = "";
  render();
  if (callback.applied) {
    announce(`${PLATFORM_LABELS[callback.platform]} bağlandı. Kanal: ${callback.channel}.`);
  }

  return {
    getState() {
      return state;
    },
  };
}

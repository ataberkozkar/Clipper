import { PLATFORM_LABELS } from "./accounts.js";
import { decideClip } from "./clips.js";

function row(whoClass, who, content) {
  const line = document.createElement("p");
  line.className = "msg";
  const name = document.createElement("span");
  name.className = `who ${whoClass}`;
  name.textContent = who;
  const body = document.createElement("span");
  if (typeof content === "string") body.textContent = content;
  else body.append(content);
  line.append(name, body);
  return line;
}

function shownName(raw, decision) {
  if (decision.ok) return decision.user;
  if (typeof raw !== "string") return "birisi";
  const trimmed = raw.trim().replace(/^@+/, "");
  return trimmed || "birisi";
}

/**
 * Demo control: fires !clip as a chosen chat user and shows the bot reply.
 * There is no Kick or Twitch chat behind this. A valid command asks this
 * site's own server for a same-origin file.
 */
export function setupClipDemo({ form, log, getAccount }) {
  if (!form || !log || typeof getAccount !== "function") return;
  const feed = log.querySelector("[data-demo-feed]");
  const status = log.querySelector("[data-demo-status]");
  const userInput = form.querySelector("[data-demo-user]");
  const platformInput = form.querySelector("[data-demo-platform]");
  const error = form.querySelector("[data-demo-error]");
  const submit = form.querySelector("[type='submit']");
  if (!feed || !userInput || !platformInput) return;

  let busy = false;

  function setStatus(text) {
    if (status) status.textContent = text;
  }

  function push(line) {
    feed.querySelector("[data-demo-placeholder]")?.remove();
    feed.append(line);
    const lines = [...feed.querySelectorAll(".msg")];
    while (lines.length > 8) lines.shift().remove();
    line.scrollIntoView({ block: "nearest" });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    if (error) error.textContent = "";

    const platform = platformInput.value;
    const label = PLATFORM_LABELS[platform] ?? "Kanal";
    const account = getAccount(platform) ?? {
      channel: null,
      assignees: [],
      clipMode: "assigned",
    };
    const decision = decideClip({
      platform,
      channel: account.channel,
      user: userInput.value,
      mode: account.clipMode ?? "assigned",
      assignees: account.assignees ?? [],
    });

    const pill = document.createElement("span");
    pill.className = "cmd-pill";
    pill.textContent = "!clip";
    push(row("who-mod", shownName(userInput.value, decision), pill));

    if (!decision.ok) {
      const reply = row("who-bot", "Clipper", `${label}: ${decision.message}`);
      reply.dataset.demoReply = decision.code;
      push(reply);
      setStatus("reddedildi");
      return;
    }

    busy = true;
    if (submit) submit.disabled = true;
    try {
      await ensureStaticClips();
      const response = await fetch(clipApiUrl(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          platform: decision.platform,
          channel: decision.channel,
          user: decision.user,
          mode: decision.mode,
          assignees: account.assignees ?? [],
        }),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      const urlValue = typeof payload?.url === "string" ? payload.url : "";
      const sameOriginPath = urlValue.startsWith("/") && !urlValue.startsWith("//");
      if (!response.ok || !payload?.ok || !sameOriginPath) {
        const reply = row(
          "who-bot",
          "Clipper",
          `${label}: ${payload?.message || "Klip oluşturulamadı."}`,
        );
        reply.dataset.demoReply = payload?.code || "error";
        push(reply);
        setStatus("oluşmadı");
        return;
      }

      const absolute = new URL(withSiteBase(urlValue), window.location.origin);
      if (absolute.origin !== window.location.origin) {
        const reply = row("who-bot", "Clipper", `${label}: Bağlantı bu sitenin adresi değil.`);
        reply.dataset.demoReply = "origin";
        push(reply);
        setStatus("oluşmadı");
        return;
      }

      const text = document.createElement("span");
      text.textContent =
        `${label}: klip hazır. 2,5 dakika önce, 2,5 dakika sonra. ` +
        "Dosya bu sitede. 30 dakika indirilebilir, sonra silinir. ";
      const link = document.createElement("a");
      link.className = "chat-link";
      link.href = absolute.pathname;
      link.target = "_blank";
      link.rel = "noopener";
      link.dataset.downloadUrl = absolute.pathname;
      link.textContent = absolute.href;
      text.append(link);

      const reply = row("who-bot", "Clipper", text);
      reply.dataset.demoReply = "ready";
      push(reply);
      setStatus("bağlantı düştü");
    } catch {
      const reply = row("who-bot", "Clipper", `${label}: Klip sunucusuna ulaşılamadı.`);
      reply.dataset.demoReply = "network";
      push(reply);
      setStatus("ulaşılamadı");
    } finally {
      busy = false;
      if (submit) submit.disabled = false;
    }
  });
}

function clipApiUrl() {
  return new URL("api/clips", window.location.origin + import.meta.env.BASE_URL).href;
}

function withSiteBase(urlValue) {
  const base = import.meta.env.BASE_URL || "/";
  if (base !== "/" && urlValue.startsWith("/") && !urlValue.startsWith(base)) {
    return `${base.replace(/\/$/, "")}${urlValue}`;
  }
  return urlValue;
}

async function ensureStaticClips() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  try {
    const base = import.meta.env.BASE_URL || "/";
    await navigator.serviceWorker.register(`${base}clip-sw.js`, {
      type: "module",
      scope: base,
    });
    if (navigator.serviceWorker.controller) return;
    await new Promise((resolve) => {
      const timer = window.setTimeout(resolve, 4000);
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        window.clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  } catch {
    // The dev server still answers /api/clips when the worker cannot install.
  }
}

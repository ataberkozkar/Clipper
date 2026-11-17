import { setupAccountLinking } from "./account-ui.js";
import { setupClipDemo } from "./clip-ui.js";
import { createDevOAuthProvider } from "./dev-oauth.js";

const zoneCopy = {
  before:
    "Komuttan önceki 2,5 dakika klipte kalır. Hazırlık, sessizlik ve patlamadan hemen önceki görüntü silinmez.",
  now: "Pencerenin ortası, !clip yazıldığı andır. Klip bu ana göre hizalanır: 2,5 dakika geriye, 2,5 dakika ileriye.",
  after:
    "Komuttan sonraki 2,5 dakika da içeri girer. Tepki, sohbetin yükselmesi ve yayıncının dönüşü klipte kalır.",
};

function wireRadioGroup(group, onChange) {
  const items = [...group.querySelectorAll('[role="radio"]')];

  function select(item) {
    for (const el of items) {
      const on = el === item;
      el.setAttribute("aria-checked", on ? "true" : "false");
      el.tabIndex = on ? 0 : -1;
    }
    onChange(item);
  }

  for (const [index, item] of items.entries()) {
    item.tabIndex = item.getAttribute("aria-checked") === "true" ? 0 : -1;
    item.addEventListener("click", () => select(item));
    item.addEventListener("keydown", (event) => {
      const nextKey = ["ArrowRight", "ArrowDown"].includes(event.key);
      const prevKey = ["ArrowLeft", "ArrowUp"].includes(event.key);
      if (!nextKey && !prevKey && event.key !== "Home" && event.key !== "End") return;
      event.preventDefault();
      let next = index;
      if (nextKey) next = (index + 1) % items.length;
      if (prevKey) next = (index - 1 + items.length) % items.length;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = items.length - 1;
      items[next].focus();
      select(items[next]);
    });
  }
}

const detail = document.querySelector("#zone-detail");
wireRadioGroup(document.querySelector(".track"), (item) => {
  detail.textContent = zoneCopy[item.dataset.zone];
});

const panels = [...document.querySelectorAll(".chat-panel")];
wireRadioGroup(document.querySelector(".steps"), (item) => {
  for (const panel of panels) {
    panel.classList.toggle("is-active", panel.dataset.step === item.dataset.step);
  }
});

async function copyCommand() {
  const text = "!clip";
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-999px";
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

const copyStatus = document.querySelector("#copy-status");
for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.querySelector(".btn-label");
  const original = label.textContent;
  button.addEventListener("click", async () => {
    const ok = await copyCommand();
    label.textContent = ok ? "kopyalandı" : "kopyalanamadı";
    copyStatus.textContent = ok ? "!clip panoya kopyalandı." : "!clip kopyalanamadı.";
    window.setTimeout(() => {
      label.textContent = original;
    }, 1400);
  });
}

const header = document.querySelector(".site-header");
const nav = document.querySelector("#site-nav");
const navToggle = document.querySelector(".nav-toggle");

function setNav(open) {
  nav.classList.toggle("is-open", open);
  navToggle.setAttribute("aria-expanded", open ? "true" : "false");
}

navToggle.addEventListener("click", () => {
  setNav(navToggle.getAttribute("aria-expanded") !== "true");
});

for (const link of nav.querySelectorAll("a")) {
  link.addEventListener("click", () => setNav(false));
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setNav(false);
});

function onScroll() {
  header.classList.toggle("is-stuck", window.scrollY > 8);
}

onScroll();
document.addEventListener("scroll", onScroll, { passive: true });

// Local stand-in until a real Kick/Twitch callback can replace this provider.
// authorize() may redirect; completeCallback() should return { platform, channel }.
const linking = setupAccountLinking({
  section: document.querySelector("#hesaplar"),
  dialog: document.querySelector("#link-dialog"),
  live: document.querySelector("#account-live"),
  createProvider: (requestChannel) => createDevOAuthProvider(requestChannel),
});

setupClipDemo({
  form: document.querySelector("#clip-demo"),
  log: document.querySelector("[data-demo-log]"),
  getAccount(platform) {
    return linking.getState()[platform];
  },
});

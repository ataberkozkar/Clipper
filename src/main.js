import { setupAccountLinking } from "./account-ui.js";

const header = document.querySelector(".site-header");

function onScroll() {
  header.classList.toggle("is-stuck", window.scrollY > 8);
}

onScroll();
document.addEventListener("scroll", onScroll, { passive: true });

setupAccountLinking({
  section: document.querySelector("#hesaplar"),
  dialog: document.querySelector("#link-dialog"),
  live: document.querySelector("#account-live"),
});

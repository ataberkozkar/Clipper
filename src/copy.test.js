import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const main = fs.readFileSync(new URL("./main.js", import.meta.url), "utf8");
const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");

function rejectsOldWindow(text) {
  assert.equal(/\b10 dakika\b/.test(text), false);
  assert.equal(/on dakika/.test(text), false);
  assert.equal(/beş dakika önce/.test(text), false);
  assert.equal(/beş dakika sonra/.test(text), false);
  assert.equal(/(^|[^,\d])5 dakika önce/.test(text), false);
  assert.equal(/(^|[^,\d])5 dakika sonra/.test(text), false);
  assert.equal(/[−-]5:00/.test(text), false);
  assert.equal(/\+5:00/.test(text), false);
  assert.equal(/[−+]5 dk/.test(text), false);
}

test("landing copy describes one Short, 90 seconds each side, and one picture", () => {
  rejectsOldWindow(html);
  rejectsOldWindow(main);
  assert.match(html, /90 saniye önce/);
  assert.match(html, /90 saniye sonra/);
  assert.match(html, /Moderatör sohbete !clip yazar/);
  assert.match(html, /Bot bekler/);
  assert.match(html, /Kick’in kendi klibi/);
  assert.match(html, /ekran üstte,\s*kamera altta/i);
  assert.equal((html.match(/<img\b/g) || []).length, 1);
  assert.match(html, /src="\/stack\.svg"/);
  assert.equal(/2,5 dakika/.test(html), false);
  assert.equal(/2,5 dakika/.test(main), false);
  assert.equal(/id="deneme"|id="formatlar"|id="platformlar"|class="chat"/.test(html), false);
  assert.equal(/data-platform="twitch"/.test(html), false);
  assert.match(html, /Kanal adı yazmak bağlantı sayılmaz/);
  assert.match(readme, /90 seconds before/);
  assert.match(readme, /90 seconds after/);
  assert.match(readme, /30 minutes/);
  assert.match(readme, /1080×1920/);
  assert.match(readme, /face camera/);
  assert.match(readme, /\/oauth\/kick/);
  assert.match(readme, /\/kick\/webhook/);
  assert.equal(/2\.5 minutes/.test(readme), false);
  assert.equal(/(^|[^.\d])5 minutes before/.test(readme), false);
  assert.equal(/(^|[^.\d])5 minutes after/.test(readme), false);
});

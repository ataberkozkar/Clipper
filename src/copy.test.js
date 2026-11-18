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

test("landing copy describes the 90 second sides and the 30 minute file", () => {
  rejectsOldWindow(html);
  rejectsOldWindow(main);
  assert.match(html, /90 saniye önce/);
  assert.match(html, /90 saniye sonra/);
  assert.equal(/2,5 dakika/.test(html), false);
  assert.equal(/2,5 dakika/.test(main), false);
  assert.match(html, /30 dakika/);
  assert.match(html, /Belirli kişiler/);
  assert.match(html, /Sohbetteki herkes/);
  assert.match(html, /bu sitenin kendi adresindedir|bu siteden/);
  assert.match(html, /ekran üstte, kamera altta/);
  assert.match(html, /Dosya bir video değildir/);
  assert.match(main, /90 saniye/);
  assert.match(readme, /90 seconds before/);
  assert.match(readme, /90 seconds after/);
  assert.match(readme, /30 minutes/);
  assert.match(readme, /1080×1920/);
  assert.match(readme, /face camera/);
  assert.equal(/2\.5 minutes/.test(readme), false);
  assert.equal(/(^|[^.\d])5 minutes before/.test(readme), false);
  assert.equal(/(^|[^.\d])5 minutes after/.test(readme), false);
});

import assert from "node:assert/strict";
import test from "node:test";
import { combineLayouts, detectLayout, fallbackLayout, layoutNote } from "./layout.js";

const SCREEN = [20, 80, 240];
const SKIN = [240, 160, 112];
const EYE = [16, 16, 16];
const GRAY = [180, 180, 180];

function frame(width, height, color) {
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] = color[0];
    rgb[i + 1] = color[1];
    rgb[i + 2] = color[2];
  }
  return rgb;
}

function fill(rgb, width, x, y, w, h, color) {
  for (let yy = y; yy < y + h; yy += 1) {
    for (let xx = x; xx < x + w; xx += 1) {
      const p = (yy * width + xx) * 3;
      rgb[p] = color[0];
      rgb[p + 1] = color[1];
      rgb[p + 2] = color[2];
    }
  }
}

function faceFrame() {
  const width = 160;
  const height = 90;
  const rgb = frame(width, height, SCREEN);
  fill(rgb, width, 8, 6, 48, 32, SKIN);
  fill(rgb, width, 14, 12, 8, 8, EYE);
  fill(rgb, width, 36, 12, 8, 8, EYE);
  return { rgb, width, height, face: { x: 8, y: 6, w: 48, h: 32 } };
}

test("a face panel and the remaining screen are separate rectangles", () => {
  const { rgb, width, height, face } = faceFrame();
  const layout = detectLayout(rgb, width, height);
  assert.equal(layout.found, true);
  assert.equal(layout.method, "detected");
  assert.deepEqual(layout.face, face);
  assert.equal(layout.screen.x >= face.x + face.w || layout.screen.y >= face.y + face.h, true);
  assert.equal(layout.screen.w * layout.screen.h > face.w * face.h, true);
  assert.match(layoutNote(layout), /görüntüden bulundu/);
});

test("a skin rectangle without eyes is not a face camera", () => {
  const width = 160;
  const height = 90;
  const rgb = frame(width, height, SCREEN);
  fill(rgb, width, 8, 6, 48, 32, SKIN);
  const layout = detectLayout(rgb, width, height);
  assert.equal(layout.found, false);
  assert.equal(layout.method, "fallback");
  assert.deepEqual(layout.face, fallbackLayout(width, height).face);
  assert.match(layoutNote(layout), /Yedek kadraj/);
});

test("a face inside a larger panel snaps out to that panel", () => {
  const width = 160;
  const height = 90;
  const rgb = frame(width, height, SCREEN);
  fill(rgb, width, 8, 8, 80, 56, GRAY);
  fill(rgb, width, 20, 16, 40, 32, SKIN);
  fill(rgb, width, 26, 22, 8, 8, EYE);
  fill(rgb, width, 46, 22, 8, 8, EYE);
  const layout = detectLayout(rgb, width, height);
  assert.equal(layout.method, "detected");
  assert.equal(layout.face.x <= 8, true);
  assert.equal(layout.face.y <= 8, true);
  assert.equal(layout.face.x + layout.face.w >= 88, true);
  assert.equal(layout.face.y + layout.face.h >= 64, true);
});

test("frames that disagree fall back instead of jumping the camera", () => {
  const { rgb, width, height } = faceFrame();
  const found = detectLayout(rgb, width, height);
  const other = detectLayout(rgb, width, height);
  other.face = { ...other.face, x: other.face.x + 40 };
  const layout = combineLayouts([found, other, found], width, height);
  assert.equal(layout.method, "fallback");
});

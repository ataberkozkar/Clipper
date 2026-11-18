/**
 * Finds the face-camera panel and the broadcast screen in one frame.
 *
 * The face camera is a compact skin-toned region with a pair of dark eyes,
 * snapped out to the rectangular panel around it. The screen is the largest
 * rectangle that does not overlap that panel. Frames are raw RGB bytes.
 * When nothing qualifies, {@link fallbackLayout} is the only guess.
 */

const MIN_AREA = 0.02;
const MAX_AREA = 0.45;

export function isSkin(r, g, b) {
  return r > 95 && g > 40 && b > 20 && r > g && r > b && r - g > 15;
}

function evenDown(value) {
  const n = Math.max(0, Math.floor(value));
  return n - (n % 2);
}

export function fitRect(rect, width, height) {
  if (!rect) return null;
  let x = evenDown(rect.x);
  let y = evenDown(rect.y);
  let w = evenDown(rect.w);
  let h = evenDown(rect.h);
  if (x >= width) x = evenDown(width - 2);
  if (y >= height) y = evenDown(height - 2);
  if (x + w > width) w = evenDown(width - x);
  if (y + h > height) h = evenDown(height - y);
  if (w < 2 || h < 2) return null;
  return { x, y, w, h };
}

/** Largest rectangle that does not overlap `cam`. */
export function screenRect(width, height, cam) {
  const right = cam.x + cam.w;
  const bottom = cam.y + cam.h;
  const slabs = [
    { x: 0, y: 0, w: cam.x, h: height },
    { x: right, y: 0, w: width - right, h: height },
    { x: 0, y: 0, w: width, h: cam.y },
    { x: 0, y: bottom, w: width, h: height - bottom },
  ];
  let best = null;
  let bestArea = 0;
  for (const slab of slabs) {
    const fitted = fitRect(slab, width, height);
    if (!fitted) continue;
    const area = fitted.w * fitted.h;
    if (area > bestArea) {
      best = fitted;
      bestArea = area;
    }
  }
  return best;
}

/**
 * Fixed bottom-right 16:9 slot, 28% of the frame width.
 * Used only when detection finds no face panel.
 */
export function fallbackLayout(width, height) {
  const camW = Math.max(2, evenDown(Math.round(width * 0.28)));
  const camH = Math.max(2, evenDown(Math.round(camW * 9 / 16)));
  const face = fitRect(
    { x: width - camW, y: height - camH, w: camW, h: camH },
    width,
    height,
  );
  const screen = face ? screenRect(width, height, face) : null;
  return { face, screen, found: false, method: "fallback" };
}

export function layoutNote(result) {
  if (!result || result.method === "fallback" || result.found === false) {
    return "Algılama yüz veya ekran bulamadı. Yedek kadraj kullanıldı: üstte kalan en büyük dikdörtgen, altta sağ alt 16:9 kamera yeri.";
  }
  if (result.method === "face-only" || !result.screen) {
    return "Ekran bölgesi yok. Üst yarı bulanık dolgu, altta kamera.";
  }
  return "Ekran üstte, kamera altta. Yüz kamerası ve ekran görüntüden bulundu.";
}

function pixel(rgb, width, x, y) {
  const p = (y * width + x) * 3;
  return [rgb[p], rgb[p + 1], rgb[p + 2]];
}

function columnEdge(rgb, width, x, y0, y1) {
  if (x <= 0 || x >= width) return 0;
  let sum = 0;
  let n = 0;
  const step = Math.max(1, Math.floor((y1 - y0) / 24));
  for (let y = y0; y < y1; y += step) {
    const a = pixel(rgb, width, x - 1, y);
    const b = pixel(rgb, width, x, y);
    sum += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    n += 1;
  }
  return n ? sum / n : 0;
}

function rowEdge(rgb, width, y, x0, x1) {
  if (y <= 0 || y >= (rgb.length / 3 / width)) return 0;
  let sum = 0;
  let n = 0;
  const step = Math.max(1, Math.floor((x1 - x0) / 24));
  for (let x = x0; x < x1; x += step) {
    const a = pixel(rgb, width, x, y - 1);
    const b = pixel(rgb, width, x, y);
    sum += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    n += 1;
  }
  return n ? sum / n : 0;
}

function snapPanel(rgb, width, height, box) {
  const next = { ...box };
  const growX = Math.max(4, Math.round(box.w * 1.6));
  const growY = Math.max(4, Math.round(box.h * 1.8));

  let leftAt = next.x;
  let leftBest = columnEdge(rgb, width, next.x, next.y, next.y + next.h);
  const leftLimit = Math.max(1, next.x - growX);
  for (let x = next.x - 1; x >= leftLimit; x -= 1) {
    const edge = columnEdge(rgb, width, x, next.y, next.y + next.h);
    if (edge > leftBest) {
      leftBest = edge;
      leftAt = x;
    }
  }
  if (leftAt < next.x && leftBest > 70) {
    next.w += next.x - leftAt;
    next.x = leftAt;
  }

  let rightAt = next.x + next.w;
  let rightBest = columnEdge(rgb, width, rightAt, next.y, next.y + next.h);
  const rightLimit = Math.min(width - 1, rightAt + growX);
  for (let x = rightAt + 1; x <= rightLimit; x += 1) {
    const edge = columnEdge(rgb, width, x, next.y, next.y + next.h);
    if (edge > rightBest) {
      rightBest = edge;
      rightAt = x;
    }
  }
  if (rightBest > 70) next.w = rightAt - next.x;

  let topAt = next.y;
  let topBest = rowEdge(rgb, width, next.y, next.x, next.x + next.w);
  const topLimit = Math.max(1, next.y - growY);
  for (let y = next.y - 1; y >= topLimit; y -= 1) {
    const edge = rowEdge(rgb, width, y, next.x, next.x + next.w);
    if (edge > topBest) {
      topBest = edge;
      topAt = y;
    }
  }
  if (topAt < next.y && topBest > 70) {
    next.h += next.y - topAt;
    next.y = topAt;
  }

  let bottomAt = next.y + next.h;
  let bottomBest = rowEdge(rgb, width, bottomAt, next.x, next.x + next.w);
  const bottomLimit = Math.min(height - 1, bottomAt + growY);
  for (let y = bottomAt + 1; y <= bottomLimit; y += 1) {
    const edge = rowEdge(rgb, width, y, next.x, next.x + next.w);
    if (edge > bottomBest) {
      bottomBest = edge;
      bottomAt = y;
    }
  }
  if (bottomBest > 70) next.h = bottomAt - next.y;

  const fitted = fitRect(next, width, height);
  if (!fitted) return fitRect(box, width, height);
  if (fitted.w * fitted.h > width * height * MAX_AREA) return fitRect(box, width, height);
  return fitted;
}

function hasEyePair(rgb, width, box) {
  const yEnd = box.y + Math.max(1, Math.floor(box.h * 0.72));
  const mid = box.x + box.w / 2;
  let left = 0;
  let right = 0;
  let leftY = 0;
  let rightY = 0;
  for (let y = box.y; y < yEnd; y += 1) {
    for (let x = box.x; x < box.x + box.w; x += 1) {
      const [r, g, b] = pixel(rgb, width, x, y);
      if (r >= 70 || g >= 70 || b >= 70) continue;
      if (x < mid) {
        left += 1;
        leftY += y;
      } else {
        right += 1;
        rightY += y;
      }
    }
  }
  if (left < 4 || right < 4) return false;
  const yGap = Math.abs(leftY / left - rightY / right);
  return yGap <= box.h * 0.28;
}

function components(mask, width, height) {
  const seen = new Uint8Array(mask.length);
  const found = [];
  const stack = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1;
    stack.push(start);
    let count = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = Math.floor(index / width);
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const neighbors = [];
      if (x > 0) neighbors.push(index - 1);
      if (x + 1 < width) neighbors.push(index + 1);
      if (y > 0) neighbors.push(index - width);
      if (y + 1 < height) neighbors.push(index + width);
      for (const next of neighbors) {
        if (!mask[next] || seen[next]) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    found.push({
      count,
      box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    });
  }
  return found;
}

function cornerDistance(box, width, height) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = Math.min(cx, width - cx);
  const dy = Math.min(cy, height - cy);
  return dx / width + dy / height;
}

export function detectLayout(rgb, width, height) {
  if (!Buffer.isBuffer(rgb) || width < 16 || height < 16 || rgb.length < width * height * 3) {
    return fallbackLayout(Math.max(width, 16), Math.max(height, 16));
  }
  const mask = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < mask.length; i += 1, p += 3) {
    if (isSkin(rgb[p], rgb[p + 1], rgb[p + 2])) mask[i] = 1;
  }
  const faces = [];
  for (const component of components(mask, width, height)) {
    const area = component.count / (width * height);
    if (area < MIN_AREA || area > MAX_AREA) continue;
    const ratio = component.box.w / component.box.h;
    if (ratio < 0.55 || ratio > 2.6) continue;
    if (!hasEyePair(rgb, width, component.box)) continue;
    const panel = snapPanel(rgb, width, height, component.box);
    if (!panel) continue;
    faces.push(panel);
  }
  if (!faces.length) return fallbackLayout(width, height);
  faces.sort((a, b) => cornerDistance(a, width, height) - cornerDistance(b, width, height));
  const face = faces[0];
  const screen = screenRect(width, height, face);
  if (!screen || screen.w * screen.h < width * height * 0.2) {
    return { face, screen: null, found: true, method: "face-only" };
  }
  return { face, screen, found: true, method: "detected" };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function combineLayouts(layouts, width, height) {
  const found = layouts.filter((item) => item?.found && item.face && item.screen);
  if (!layouts.length || found.length * 2 < layouts.length) return fallbackLayout(width, height);
  const face = fitRect({
    x: median(found.map((item) => item.face.x)),
    y: median(found.map((item) => item.face.y)),
    w: median(found.map((item) => item.face.w)),
    h: median(found.map((item) => item.face.h)),
  }, width, height);
  if (!face) return fallbackLayout(width, height);
  const xSpread = Math.max(...found.map((item) => item.face.x)) - Math.min(...found.map((item) => item.face.x));
  const ySpread = Math.max(...found.map((item) => item.face.y)) - Math.min(...found.map((item) => item.face.y));
  if (xSpread > width * 0.15 || ySpread > height * 0.15) return fallbackLayout(width, height);
  const screen = screenRect(width, height, face);
  if (!screen || screen.w * screen.h < width * height * 0.2) {
    return { face, screen: null, found: true, method: "face-only" };
  }
  return { face, screen, found: true, method: "detected" };
}

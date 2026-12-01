import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { combineLayouts, detectLayout, layoutNote } from "./layout.js";
import { CLIP_TOTAL_MS } from "../src/clips.js";

const CLIP_ID = /^clip_[0-9A-HJKMNP-TV-Z]{26}$/;
const MEDIA_HOSTS = new Set(["clips.kick.com"]);
const OUTPUT_W = 1080;
const OUTPUT_H = 1920;
const HALF_H = OUTPUT_H / 2;

export function parseKickClipUrl(value) {
  if (typeof value !== "string" || value.length > 300) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.origin !== "https://kick.com" || url.username || url.password) return null;
  const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,25})\/clips\/(clip_[0-9A-HJKMNP-TV-Z]{26})\/?$/);
  if (!match) return null;
  return { channel: match[1].toLowerCase(), id: match[2] };
}

/** Public clip media only. Livestream playback addresses are refused. */
export function clipMediaUrl(clipId, value) {
  if (!CLIP_ID.test(clipId) || typeof value !== "string" || value.length > 500) return "";
  let url;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" || url.username || url.password) return "";
  if (!MEDIA_HOSTS.has(url.hostname)) return "";
  const pathName = url.pathname.toLowerCase();
  if (!pathName.includes(clipId.toLowerCase())) return "";
  if (pathName.includes("livestream") || pathName.includes("/live/")) return "";
  const file = pathName.split("/").pop();
  if (file !== "playlist.m3u8" && !file.endsWith(".mp4")) return "";
  return url.toString();
}

function clipRecord(body) {
  if (!body || typeof body !== "object") return null;
  if (body.clip && typeof body.clip === "object") return body.clip;
  const data = body.data;
  if (data?.clip && typeof data.clip === "object") return data.clip;
  if (data && typeof data === "object" && (data.video_url || data.clip_url)) return data;
  if (body.video_url || body.clip_url) return body;
  return null;
}

async function readJson(fetchImpl, url, signal) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: signal ?? AbortSignal.timeout(12_000),
  });
  const text = typeof response.text === "function" ? await response.text() : "";
  let body = null;
  if (text && text.length <= 200_000) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return { ok: Boolean(response.ok), body };
}

/**
 * Resolves the MP4 or HLS address of a Kick clip page.
 * This never reads a channel playback URL and never records a live stream.
 */
export async function resolveKickClipMedia({ pageUrl, fetchImpl = globalThis.fetch, signal } = {}) {
  const parsed = parseKickClipUrl(pageUrl);
  if (!parsed) return "";
  let result;
  try {
    result = await readJson(fetchImpl, `https://kick.com/api/v2/clips/${parsed.id}`, signal);
  } catch {
    return "";
  }
  if (!result.ok) return "";
  const record = clipRecord(result.body);
  if (!record) return "";
  return clipMediaUrl(parsed.id, record.video_url) || clipMediaUrl(parsed.id, record.clip_url);
}

function run(command, args, { timeoutMs = 60_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      return;
    }
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk) => {
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr.push(chunk);
      if (stderr.length > 40) stderr.splice(0, stderr.length - 40);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) {
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        return;
      }
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString("utf8").trim().slice(-600);
        reject(new Error(detail || `${command} exited ${code}`));
        return;
      }
      resolve(Buffer.concat(stdout));
    });
  });
}

async function probe(file) {
  const raw = await run("ffprobe", [
    "-v", "error",
    "-show_entries", "stream=width,height,codec_type,duration:format=duration",
    "-of", "json",
    file,
  ]);
  const json = JSON.parse(raw.toString("utf8"));
  const streams = Array.isArray(json.streams) ? json.streams : [];
  const video = streams.find((stream) => stream.codec_type === "video") ?? streams[0];
  const duration = Number(video?.duration) || Number(json.format?.duration) || 0;
  return {
    width: Number(video?.width) || 0,
    height: Number(video?.height) || 0,
    duration,
    audio: streams.some((stream) => stream.codec_type === "audio"),
  };
}

function sampleTimes(duration) {
  if (!Number.isFinite(duration) || duration <= 0.4) return [0];
  const last = Math.max(0, duration - 0.08);
  return [0.12, 0.5, 0.82].map((ratio) => Math.min(duration * ratio, last));
}

async function readFrame(file, time, width, height) {
  const args = ["-v", "error"];
  if (time > 0) args.push("-ss", String(time));
  args.push("-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1");
  const rgb = await run("ffmpeg", args, { timeoutMs: 30_000 });
  if (rgb.length < width * height * 3) return null;
  return rgb.subarray(0, width * height * 3);
}

export async function detectInVideo(file) {
  const info = await probe(file);
  if (!info.width || !info.height) {
    return { layout: null, info };
  }
  const layouts = [];
  for (const time of sampleTimes(info.duration)) {
    const rgb = await readFrame(file, time, info.width, info.height);
    layouts.push(rgb ? detectLayout(rgb, info.width, info.height) : { found: false });
  }
  return { layout: combineLayouts(layouts, info.width, info.height), info };
}

function cover(input, rect, label) {
  return `[${input}]crop=${rect.w}:${rect.h}:${rect.x}:${rect.y},scale=${OUTPUT_W}:${HALF_H}:force_original_aspect_ratio=increase,crop=${OUTPUT_W}:${HALF_H}[${label}]`;
}

function blurHalf(input, label) {
  return `[${input}]scale=${OUTPUT_W}:${HALF_H}:force_original_aspect_ratio=increase,crop=${OUTPUT_W}:${HALF_H},boxblur=24:2[${label}]`;
}

function filterFor(layout) {
  const top = layout.screen ? cover("top", layout.screen, "topout") : blurHalf("top", "topout");
  const bottom = layout.face ? cover("bottom", layout.face, "bottomout") : blurHalf("bottom", "bottomout");
  return `[0:v]split=2[top][bottom];${top};${bottom};[topout][bottomout]vstack=inputs=2[v]`;
}

/**
 * Renders a 1080×1920 file. The screen fills the top half and the face
 * camera fills the bottom half. Each region is cover-cropped. A missing
 * region is the only case that uses a blurred fill.
 */
export async function renderStacked(inputPath, outputPath, { signal } = {}) {
  const detected = await detectInVideo(inputPath);
  const layout = detected.layout;
  if (!layout?.face && !layout?.screen) {
    throw new Error("clip has no picture");
  }
  const note = layoutNote(layout);
  const args = [
    "-y",
    "-v", "error",
    "-i", inputPath,
    "-filter_complex", filterFor(layout),
    "-map", "[v]",
  ];
  if (detected.info.audio) args.push("-map", "0:a:0?", "-c:a", "aac");
  else args.push("-an");
  args.push(
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "-metadata", `comment=${note}`,
    outputPath,
  );
  await run("ffmpeg", args, { timeoutMs: 180_000, signal });
  return { layout, note };
}

async function downloadClip(mediaUrl, outputPath, signal) {
  await run("ffmpeg", [
    "-y",
    "-v", "error",
    "-i", mediaUrl,
    "-t", `${CLIP_TOTAL_MS / 1000}`,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "23",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-movflags", "+faststart",
    outputPath,
  ], { timeoutMs: 180_000, signal });
  const stat = await fs.stat(outputPath);
  if (stat.size < 1024 || stat.size > 120 * 1024 * 1024) {
    throw new Error("clip file is an unexpected size");
  }
}

/**
 * Downloads one Kick clip and stacks it. The page URL is the clip Kick
 * already created. The live stream is not opened.
 */
export async function stackKickClip({ pageUrl, fetchImpl = globalThis.fetch, signal } = {}) {
  const mediaUrl = await resolveKickClipMedia({ pageUrl, fetchImpl, signal });
  if (!mediaUrl) return { ok: false, code: "media" };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipper-montage-"));
  try {
    const source = path.join(directory, "source.mp4");
    const output = path.join(directory, "stacked.mp4");
    await downloadClip(mediaUrl, source, signal);
    const rendered = await renderStacked(source, output, { signal });
    const bytes = await fs.readFile(output);
    return {
      ok: true,
      bytes,
      layout: rendered.layout.method,
      note: rendered.note,
    };
  } catch (error) {
    if (error?.name === "AbortError") return { ok: false, code: "closed" };
    return { ok: false, code: "montage" };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

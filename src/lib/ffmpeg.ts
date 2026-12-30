/**
 * FFmpeg resolution and audio preparation for transcription.
 *
 * The bundled binary comes from @ffmpeg-installer/<platform>-<arch>. In a packaged
 * app, electron/after-pack.mjs copies the matching one into Resources/ffmpeg/ and
 * electron/main.mjs passes its path down as FFMPEG_PATH.
 */

import { execFile, spawn } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import os from "os";
import { createRequire } from "module";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

/** OpenAI rejects uploads over 25 MB. Leave headroom for multipart overhead. */
export const MAX_UPLOAD_BYTES = 24 * 1024 * 1024;

let cachedPath: string | null | undefined;

function candidatePaths(): string[] {
  const paths: string[] = [];

  if (process.env.FFMPEG_PATH) paths.push(process.env.FFMPEG_PATH);

  // Dev / unpacked: resolve the per-platform package out of node_modules.
  const pkg = `@ffmpeg-installer/${process.platform}-${process.arch}`;
  const binary = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  try {
    paths.push(path.join(path.dirname(require.resolve(`${pkg}/package.json`)), binary));
  } catch {
    // Package not installed for this platform — fall through to PATH.
  }

  // Last resort: whatever the user already has installed.
  paths.push(process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

  return paths;
}

/**
 * Locate a usable ffmpeg. Returns null if none works, so callers can surface a
 * clear message instead of a spawn ENOENT.
 */
export async function resolveFfmpeg(): Promise<string | null> {
  if (cachedPath !== undefined) return cachedPath;

  for (const candidate of candidatePaths()) {
    try {
      // Bundled binaries can lose their exec bit (pnpm skips the package's
      // chmod postinstall), so restore it before probing.
      if (path.isAbsolute(candidate) && process.platform !== "win32") {
        try {
          fs.chmodSync(candidate, 0o755);
        } catch {
          // Not ours to chmod — the probe below decides whether it works.
        }
      }
      await execFileAsync(candidate, ["-version"], { timeout: 10_000 });
      cachedPath = candidate;
      return cachedPath;
    } catch {
      continue;
    }
  }

  cachedPath = null;
  return null;
}

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
      // ffmpeg is chatty; only the tail matters for diagnosing a failure.
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}\n${stderr.trim()}`));
    });
  });
}

/** Scratch directory for intermediate audio, removed by cleanupWorkDir. */
export function createWorkDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ytgrabber-transcribe-"));
}

export function cleanupWorkDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Temp files; the OS will reap them.
  }
}

/**
 * Whether the file carries an audio track.
 *
 * YouTube's adaptive formats are video-only, so the file behind a "144p" or
 * "720p" download often has nothing to transcribe. Decoding 0.1s of the first
 * audio stream is the cheapest reliable check.
 */
export async function hasAudioStream(ffmpeg: string, inputPath: string): Promise<boolean> {
  try {
    await run(ffmpeg, ["-v", "error", "-i", inputPath, "-map", "0:a:0", "-t", "0.1", "-f", "null", "-"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Strip video and downmix to 16 kHz mono 32 kbps MP3 — plenty for speech
 * recognition, and about 14 MB per hour, so most videos fit in one upload.
 */
export async function extractAudio(
  ffmpeg: string,
  inputPath: string,
  workDir: string
): Promise<string> {
  const outputPath = path.join(workDir, "audio.mp3");
  await run(ffmpeg, [
    "-y",
    "-i", inputPath,
    "-vn",
    "-ac", "1",
    "-ar", "16000",
    "-b:a", "32k",
    "-f", "mp3",
    outputPath,
  ]);
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
    throw new Error("ffmpeg produced no audio — the file may have no audio track");
  }
  return outputPath;
}

/**
 * Split audio into pieces that fit the upload limit. Returns [audioPath] when
 * the file already fits, which is the common case below ~100 minutes.
 *
 * Segments are cut at fixed times with no overlap, so a word straddling a
 * boundary can be clipped. At 100-minute segments that is rare enough to accept.
 */
export async function splitAudio(
  ffmpeg: string,
  audioPath: string,
  workDir: string,
  durationSeconds: number
): Promise<string[]> {
  const size = fs.statSync(audioPath).size;
  if (size <= MAX_UPLOAD_BYTES) return [audioPath];

  if (!durationSeconds || durationSeconds <= 0) {
    throw new Error("Cannot split audio: video duration is unknown");
  }

  const bytesPerSecond = size / durationSeconds;
  // 90% of the limit absorbs bitrate variation between segments.
  const segmentSeconds = Math.max(60, Math.floor((MAX_UPLOAD_BYTES * 0.9) / bytesPerSecond));

  const segmentDir = path.join(workDir, "segments");
  fs.mkdirSync(segmentDir, { recursive: true });

  await run(ffmpeg, [
    "-y",
    "-i", audioPath,
    "-f", "segment",
    "-segment_time", String(segmentSeconds),
    "-c", "copy",
    path.join(segmentDir, "chunk_%03d.mp3"),
  ]);

  const chunks = fs
    .readdirSync(segmentDir)
    .filter((f) => f.endsWith(".mp3"))
    .sort()
    .map((f) => path.join(segmentDir, f));

  if (chunks.length === 0) throw new Error("ffmpeg produced no audio segments");

  const oversized = chunks.find((c) => fs.statSync(c).size > 25 * 1024 * 1024);
  if (oversized) {
    throw new Error(`Audio segment ${path.basename(oversized)} still exceeds the 25 MB API limit`);
  }

  return chunks;
}

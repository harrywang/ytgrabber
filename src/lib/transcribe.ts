/**
 * Transcription via OpenAI's gpt-transcribe model, and Markdown assembly.
 *
 * https://developers.openai.com/api/docs/models/gpt-transcribe
 */

import fs from "fs";
import path from "path";
import OpenAI, { toFile } from "openai";

export const TRANSCRIBE_MODEL = "gpt-transcribe";

/** USD per minute of audio, for the cost estimate shown in the UI. */
export const USD_PER_MINUTE = 0.0045;

export interface TranscriptMeta {
  title?: string;
  channel?: string;
  videoId?: string;
  url: string;
  duration?: number;
  uploadDate?: string;
}

/**
 * Transcribe one audio file. Streams so the caller can show live progress;
 * falls back to a single non-streaming request if streaming is unavailable.
 */
export async function transcribeChunk(
  client: OpenAI,
  filePath: string,
  onDelta?: (text: string) => void
): Promise<string> {
  // Buffer rather than stream the upload: a fs.ReadStream body fails with an
  // APIConnectionError under Node's fetch. Chunks are capped at ~24 MB.
  const readUpload = () =>
    toFile(fs.readFileSync(filePath), path.basename(filePath), { type: "audio/mpeg" });

  try {
    const stream = await client.audio.transcriptions.create({
      file: await readUpload(),
      model: TRANSCRIBE_MODEL,
      stream: true,
    });

    let text = "";
    for await (const event of stream as AsyncIterable<unknown>) {
      if (typeof event === "string") {
        text += event;
        onDelta?.(event);
        continue;
      }
      const e = event as { type?: string; delta?: string; text?: string };
      if (e.type === "transcript.text.delta" && e.delta) {
        text += e.delta;
        onDelta?.(e.delta);
      } else if (e.type === "transcript.text.done" && typeof e.text === "string") {
        text = e.text;
      }
    }
    if (text.trim()) return text.trim();
    // Empty stream result — retry without streaming rather than return nothing.
  } catch (err) {
    // Authentication and quota problems will fail the same way again, so don't
    // waste a second upload on them.
    const status = (err as { status?: number }).status;
    if (status === 401 || status === 403 || status === 429) throw err;
  }

  const result = await client.audio.transcriptions.create({
    file: await readUpload(),
    model: TRANSCRIBE_MODEL,
    response_format: "text",
  });

  return (typeof result === "string" ? result : (result as { text?: string }).text ?? "").trim();
}

function formatDuration(seconds?: number): string {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** YouTube gives upload_date as YYYYMMDD. */
function formatUploadDate(raw?: string): string {
  if (!raw || !/^\d{8}$/.test(raw)) return raw || "";
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

function yamlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Group sentences into paragraphs. gpt-transcribe returns punctuated prose as
 * one long line, which is unreadable as Markdown.
 */
function toParagraphs(text: string, sentencesPerParagraph = 4): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return "";

  const sentences = normalized.match(/[^.!?]+(?:[.!?]+(?:["')\]]+)?|$)/g);
  if (!sentences) return normalized;

  const paragraphs: string[] = [];
  for (let i = 0; i < sentences.length; i += sentencesPerParagraph) {
    const paragraph = sentences
      .slice(i, i + sentencesPerParagraph)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ");
    if (paragraph) paragraphs.push(paragraph);
  }
  return paragraphs.join("\n\n");
}

export function buildMarkdown(
  meta: TranscriptMeta,
  transcript: string,
  transcribedAt: string
): string {
  const frontmatter = [
    "---",
    `title: ${yamlString(meta.title || "Unknown")}`,
    meta.channel ? `channel: ${yamlString(meta.channel)}` : null,
    `url: ${meta.url}`,
    meta.videoId ? `video_id: ${meta.videoId}` : null,
    meta.duration ? `duration: ${yamlString(formatDuration(meta.duration))}` : null,
    meta.uploadDate ? `upload_date: ${formatUploadDate(meta.uploadDate)}` : null,
    `transcribed_at: ${transcribedAt}`,
    `model: ${TRANSCRIBE_MODEL}`,
    "---",
  ]
    .filter(Boolean)
    .join("\n");

  const body = toParagraphs(transcript);

  return `${frontmatter}\n\n# ${meta.title || "Transcript"}\n\n${body}\n`;
}

/** Transcript filename derived from the downloaded media file. */
export function transcriptFilename(mediaFilename: string): string {
  const base = mediaFilename.replace(/\.[^.]+$/, "");
  return `${base}.md`;
}

export function estimateCostUsd(durationSeconds?: number): number {
  if (!durationSeconds || durationSeconds <= 0) return 0;
  return (durationSeconds / 60) * USD_PER_MINUTE;
}

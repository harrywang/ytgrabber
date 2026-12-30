import { NextRequest } from "next/server";
import { YtGrab } from "ytgrab";
import OpenAI from "openai";
import path from "path";
import fs from "fs";
import os from "os";
import {
  resolveFfmpeg,
  createWorkDir,
  cleanupWorkDir,
  extractAudio,
  splitAudio,
  hasAudioStream,
} from "@/lib/ffmpeg";
import { transcribeChunk, buildMarkdown, transcriptFilename } from "@/lib/transcribe";
import { getApiKey } from "@/lib/settings";

type SendFn = (data: Record<string, unknown>) => void;

interface Format {
  format_id?: string;
  acodec?: string;
  vcodec?: string;
  abr?: number;
  tbr?: number;
}

/** Turn ytgrab/YouTube failures into something the user can act on. */
function describeDownloadError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/not a bot/i.test(message)) {
    return "YouTube is asking this network to prove it isn't a bot, so it won't serve the video right now. Wait a few minutes and try again; if you're on a VPN, turn it off.";
  }
  if (/HTTP (Error )?403/i.test(message)) {
    return "YouTube refused to send the video data (HTTP 403). Try again in a minute or pick another quality. If it keeps failing, YouTube has probably changed something and the app needs an update.";
  }
  if (/ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/.test(message)) {
    return "Lost the connection to YouTube. Check your internet connection and try again.";
  }
  return message ? `Download failed: ${message}` : "Download failed for an unknown reason.";
}

/** Attempts before giving up on finding a downloadable audio source. */
const MAX_AUDIO_ATTEMPTS = 4;

/**
 * Rank formats to try as a transcription audio source, cheapest first.
 *
 * Audio-only streams are by far the smallest, but YouTube serves some of them
 * over adaptive endpoints that ytgrab cannot always fetch, so progressive
 * muxed formats follow as a fallback.
 */
function audioSourceCandidates(formats: Format[]): string[] {
  const hasAudio = (f: Format) => Boolean(f.acodec && f.acodec !== "none");
  const hasVideo = (f: Format) => Boolean(f.vcodec && f.vcodec !== "none");
  const bitrate = (f: Format) => f.abr || f.tbr || 0;

  const audioOnly = formats
    .filter((f) => f.format_id && hasAudio(f) && !hasVideo(f))
    .sort((a, b) => bitrate(a) - bitrate(b));

  const muxed = formats
    .filter((f) => f.format_id && hasAudio(f) && hasVideo(f))
    .sort((a, b) => bitrate(a) - bitrate(b));

  const ids = [...audioOnly, ...muxed].map((f) => f.format_id as string);
  // "bestaudio" lets ytgrab pick when the extractor listed nothing usable.
  return [...new Set([...ids, "bestaudio"])];
}

/**
 * Fetch something with an audio track into a scratch directory.
 *
 * Needed when the downloaded file is silent — YouTube's adaptive video formats
 * carry no audio, so a "144p" or 4K download has nothing to transcribe.
 * Candidates are tried in order because an individual stream may fail to
 * download even though the extractor listed it.
 */
async function downloadAudioSource(
  url: string,
  workDir: string,
  ffmpeg: string
): Promise<string> {
  const probe = await new YtGrab().getInfo(url);
  const formats = ((probe as Record<string, unknown>).formats as Format[] | undefined) || [];
  const candidates = audioSourceCandidates(formats).slice(0, MAX_AUDIO_ATTEMPTS);

  let lastError = "no audio formats listed for this video";

  for (const [index, format] of candidates.entries()) {
    const sourceDir = path.join(workDir, `source-${index}`);
    fs.mkdirSync(sourceDir, { recursive: true });

    try {
      await new YtGrab({ format, paths: { home: sourceDir } }).download(url);

      const files = fs.readdirSync(sourceDir).filter((f) => !f.endsWith(".part"));
      const downloaded = files[0] ? path.join(sourceDir, files[0]) : null;

      if (downloaded && (await hasAudioStream(ffmpeg, downloaded))) {
        return downloaded;
      }
      lastError = `format ${format} produced no audio`;
    } catch (error: unknown) {
      lastError = `format ${format}: ${error instanceof Error ? error.message : "download failed"}`;
    }

    fs.rmSync(sourceDir, { recursive: true, force: true });
  }

  throw new Error(`Could not download audio for this video (${lastError})`);
}

interface TranscriptionArgs {
  mediaPath: string | null;
  downloadDir: string;
  url: string;
  info: Record<string, unknown> | undefined;
  send: SendFn;
}

/**
 * Extract audio from the downloaded media and transcribe it to Markdown.
 *
 * Returns the transcript filename, or null if transcription failed — a failure
 * here is reported as a warning so the successful download is still delivered.
 */
async function runTranscription({
  mediaPath,
  downloadDir,
  url,
  info,
  send,
}: TranscriptionArgs): Promise<string | null> {
  let workDir: string | null = null;

  try {
    const apiKey = getApiKey();
    if (!apiKey) {
      throw new Error("No OpenAI API key saved — add one in the transcription options");
    }

    const ffmpeg = await resolveFfmpeg();
    if (!ffmpeg) {
      throw new Error("FFmpeg not found — reinstall the app or install ffmpeg on your system");
    }

    workDir = createWorkDir();

    // Reuse the downloaded file when it has sound; otherwise pull an audio-only
    // stream, since the chosen video quality may be a silent adaptive format.
    let sourcePath = mediaPath;
    if (!sourcePath || !(await hasAudioStream(ffmpeg, sourcePath))) {
      send({ type: "status", message: "Downloading audio for transcription..." });
      sourcePath = await downloadAudioSource(url, workDir, ffmpeg);
    }

    send({ type: "status", message: "Extracting audio..." });
    const audioPath = await extractAudio(ffmpeg, sourcePath, workDir);

    const duration = typeof info?.duration === "number" ? info.duration : 0;
    const chunks = await splitAudio(ffmpeg, audioPath, workDir, duration);

    const client = new OpenAI({ apiKey });
    const parts: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const label = chunks.length > 1 ? ` (part ${i + 1} of ${chunks.length})` : "";
      send({ type: "status", message: `Transcribing${label}...` });

      let lastEmit = 0;
      let preview = "";
      const text = await transcribeChunk(client, chunks[i], (delta) => {
        preview = (preview + delta).slice(-160);
        const now = Date.now();
        if (now - lastEmit > 500) {
          lastEmit = now;
          send({ type: "transcribe", chunk: i + 1, chunks: chunks.length, preview });
        }
      });
      parts.push(text);
    }

    const transcript = parts.filter(Boolean).join("\n\n").trim();
    if (!transcript) {
      throw new Error("Transcription returned no text");
    }

    send({ type: "status", message: "Writing transcript..." });
    const filename = transcriptFilename(path.basename(mediaPath || sourcePath));
    const markdown = buildMarkdown(
      {
        title: typeof info?.title === "string" ? info.title : undefined,
        channel:
          typeof info?.uploader === "string"
            ? info.uploader
            : typeof info?.channel === "string"
              ? info.channel
              : undefined,
        videoId: typeof info?.id === "string" ? info.id : undefined,
        url,
        duration: duration || undefined,
        uploadDate: typeof info?.upload_date === "string" ? info.upload_date : undefined,
      },
      transcript,
      new Date().toISOString()
    );

    fs.writeFileSync(path.join(downloadDir, filename), markdown, "utf-8");
    return filename;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Transcription failed";
    send({ type: "warning", message: `Transcription failed: ${message}` });
    return null;
  } finally {
    if (workDir) cleanupWorkDir(workDir);
  }
}

export async function POST(request: NextRequest) {
  try {
    const {
      url,
      format,
      writeSubtitles,
      subtitleLangs,
      subFormatSrt = true,
      subFormatTxt = true,
      transcribe = false,
    } = await request.json();

    if (!url) {
      return Response.json({ error: "URL is required" }, { status: 400 });
    }

    const downloadDir = path.join(os.homedir(), "Downloads", "ytgrabber");
    fs.mkdirSync(downloadDir, { recursive: true });

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (data: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };

        try {
          const options: Record<string, unknown> = {
            // The UI offers "best" as 720p; ytgrab's own "best" can be 4K.
            format: !format || format === "best" ? "720p" : format,
            // YouTube serves audio and video as separate streams to be merged.
            ffmpegLocation: (await resolveFfmpeg()) ?? undefined,
            paths: { home: downloadDir },
            writeSubtitles: writeSubtitles || false,
            writeAutoSubtitles: writeSubtitles || false,
            subtitleLanguages: subtitleLangs ? subtitleLangs.split(",").map((s: string) => s.trim()) : ["en"],
            progressHooks: [(progress: Record<string, unknown>) => {
              if (progress.status === "downloading") {
                send({
                  type: "progress",
                  fragment_index: progress.fragment_index,
                  fragment_count: progress.fragment_count,
                  downloaded_bytes: progress.downloaded_bytes,
                  speed: progress.speed,
                });
              }
            }],
          };

          const yt = new YtGrab(options);

          send({ type: "status", message: "Fetching video info..." });

          const results = await yt.download(url);
          const info = results[0] as Record<string, unknown> | undefined;

          // Trust only the path ytgrab wrote: the folder also holds earlier
          // downloads, which must not make a failure look like a success.
          const downloadedPath = typeof info?.filepath === "string" ? info.filepath : null;
          if (!downloadedPath || !fs.existsSync(downloadedPath)) {
            throw new Error("YouTube returned no downloadable video");
          }

          // Only touch the subtitles from this download: the folder also holds
          // earlier ones, which must not be converted again or deleted.
          const subtitlePaths = Array.isArray(info?.__subtitle_files)
            ? (info.__subtitle_files as string[])
            : [];
          if (writeSubtitles && subtitlePaths.length === 0) {
            send({
              type: "warning",
              message: "The video was saved, but YouTube didn't provide the subtitles. Try again or pick another language.",
            });
          }

          for (const subPath of subtitlePaths) {
            const f = path.basename(subPath);
            if (/\.(srt|vtt)$/i.test(f)) {
              const subContent = fs.readFileSync(subPath, "utf-8");

              // Generate plain text version if requested
              if (subFormatTxt) {
                const textLines = subContent
                  .split("\n")
                  .filter(line => {
                    const trimmed = line.trim();
                    if (!trimmed) return false;
                    if (/^\d+$/.test(trimmed)) return false;
                    if (/^\d{2}:\d{2}/.test(trimmed) && trimmed.includes("-->")) return false;
                    if (trimmed === "WEBVTT" || trimmed.startsWith("Kind:") || trimmed.startsWith("Language:")) return false;
                    return true;
                  })
                  .map(line => line.replace(/<[^>]+>/g, "").trim())
                  .filter(Boolean);
                const txtName = f.replace(/\.(srt|vtt)$/i, ".txt");
                fs.writeFileSync(path.join(downloadDir, txtName), textLines.join("\n"), "utf-8");
              }

              // Remove SRT/VTT if not requested
              if (!subFormatSrt) {
                fs.unlinkSync(subPath);
              }
            }
          }

          let transcriptFile: string | null = null;
          if (transcribe) {
            transcriptFile = await runTranscription({
              mediaPath: downloadedPath,
              downloadDir,
              url,
              info,
              send,
            });
          }

          const files = fs.readdirSync(downloadDir);
          const videoFile = path.basename(downloadedPath);
          const subtitleFiles = files.filter(f => /\.(vtt|srt|ass|json|txt)$/i.test(f));

          send({
            type: "done",
            title: typeof info?.title === "string" ? info.title : "Unknown",
            downloadDir,
            files: files.map(f => ({
              name: f,
              size: fs.statSync(path.join(downloadDir, f)).size,
              type:
                f === transcriptFile
                  ? "transcript"
                  : videoFile === f
                    ? "video"
                    : subtitleFiles.includes(f)
                      ? "subtitle"
                      : "other",
            })),
          });
        } catch (error: unknown) {
          console.error("Download failed:", error);
          send({ type: "error", error: describeDownloadError(error) });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Download failed";
    return Response.json({ error: message }, { status: 500 });
  }
}

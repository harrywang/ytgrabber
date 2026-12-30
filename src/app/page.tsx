"use client";

import { useState, useRef, useEffect } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Download, Loader2, RotateCcw, FolderOpen, FileVideo, FileText, FileType2, File, Check, Lock, AlertTriangle } from "lucide-react";

interface VideoInfo {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
  duration: number;
  uploader: string;
  view_count: number;
  upload_date: string;
  subtitles: string[];
  automatic_captions: string[];
}

interface DownloadedFile {
  name: string;
  size: number;
  type: "video" | "subtitle" | "transcript" | "other";
}

interface DownloadResult {
  downloadDir: string;
  files: DownloadedFile[];
}

/** Per-download overrides, so a dialog choice isn't lost to async state updates. */
interface DownloadOverrides {
  transcribe?: boolean;
  writeSubtitles?: boolean;
  subtitleLangs?: string;
}

interface KeyStatus {
  hasKey: boolean;
  maskedKey: string | null;
  source: "file" | "env" | "none";
  configPath: string;
}

const fileTypeIcon = {
  video: FileVideo,
  subtitle: FileText,
  transcript: FileType2,
  other: File,
};

/** OpenAI's published rate for gpt-transcribe, in USD per minute of audio. */
const TRANSCRIBE_USD_PER_MINUTE = 0.0045;

function formatCost(usd: number): string {
  if (usd <= 0) return "unknown";
  return usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0)
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const langFallback: Record<string, string> = {
  aa: "Afar", ab: "Abkhazian", ak: "Akan", an: "Aragonese", av: "Avaric",
  ay: "Aymara", ba: "Bashkir", bi: "Bislama", bm: "Bambara", ce: "Chechen",
  ch: "Chamorro", cr: "Cree", cv: "Chuvash", dv: "Divehi", dz: "Dzongkha",
  ee: "Ewe", fj: "Fijian", ff: "Fula", gn: "Guarani", gv: "Manx",
  ho: "Hiri Motu", hz: "Herero", ia: "Interlingua", ie: "Interlingue",
  ig: "Igbo", ii: "Sichuan Yi", ik: "Inupiaq", io: "Ido", iu: "Inuktitut",
  kj: "Kuanyama", kr: "Kanuri", ks: "Kashmiri", kv: "Komi", kw: "Cornish",
  la: "Latin", li: "Limburgish", ln: "Lingala", lu: "Luba-Katanga",
  mh: "Marshallese", na: "Nauru", nd: "Northern Ndebele", ng: "Ndonga",
  nr: "Southern Ndebele", nv: "Navajo", ny: "Chichewa", oc: "Occitan",
  oj: "Ojibwe", om: "Oromo", os: "Ossetian", pi: "Pali", rn: "Kirundi",
  rw: "Kinyarwanda", sc: "Sardinian", sg: "Sango", sm: "Samoan",
  sn: "Shona", ss: "Swati", st: "Southern Sotho", su: "Sundanese",
  tn: "Tswana", to: "Tongan", ts: "Tsonga", tw: "Twi", ty: "Tahitian",
  ve: "Venda", vo: "Volapük", wa: "Walloon", wo: "Wolof", xh: "Xhosa",
  yo: "Yoruba", za: "Zhuang",
};
const langNames = new Intl.DisplayNames(["en"], { type: "language" });
function langLabel(code: string): string {
  try {
    const name = langNames.of(code);
    if (name && name !== code) return name;
  } catch { /* fall through */ }
  return langFallback[code] || code;
}

function formatViewCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M views`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K views`;
  return `${count} views`;
}

const sampleVideos = [
  { label: "Jobs: It Comes Down to Taste", url: "https://www.youtube.com/watch?v=5y03eFMmOKY" },
  { label: "Naval Ravikant - 44 Harsh Truths", url: "https://www.youtube.com/watch?v=KyfUysrNaco" },
  { label: "Boris Cherny - Coding is largely solved", url: "https://www.youtube.com/watch?v=We7BZVKbCVw" },
  { label: "Andrej Karpathy - Intro to LLMs", url: "https://www.youtube.com/watch?v=zjkBMFhNj_g" },
];

function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-4 bg-gradient-to-b from-background to-muted/30">
      <div className="text-center space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
        <div className="space-y-3">
          <Image
            src="/ytgrabber-logo.svg"
            alt="YT Grabber Logo"
            width={64}
            height={64}
            className="mx-auto"
          />
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">YT Grabber</h1>
          <p className="text-muted-foreground">Download YouTube videos and subtitles</p>
        </div>

        <a
          href="https://github.com/harrywang/ytgrabber/releases/latest"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Button size="lg" className="px-8">
            <Download className="h-4 w-4" />
            Download for Mac / Windows
          </Button>
        </a>

        <p className="text-xs text-muted-foreground/50 mt-3">
          Free, open-source, no ads
        </p>
      </div>

      <div className="mt-8 flex items-center gap-2 text-sm text-muted-foreground/70">
        <a
          href="https://github.com/harrywang/ytgrabber"
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
        </a>
        <span>
          Made by{" "}
          <a href="https://harrywang.me/" target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2">Harry Wang</a>
          {" "}using{" "}
          <a href="https://github.com/harrywang/ytgrab" target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2">ytgrab</a>
        </span>
      </div>
    </div>
  );
}

export default function Home() {
  const [isDeployed, setIsDeployed] = useState<boolean | null>(null);

  useEffect(() => {
    const host = window.location.hostname;
    setIsDeployed(!host.includes("localhost") && !host.includes("127.0.0.1"));
  }, []);

  const [url, setUrl] = useState("");
  const [videoInfo, setVideoInfo] = useState<VideoInfo | null>(null);
  const [isLoadingInfo, setIsLoadingInfo] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Shown beside the Download button; `error` sits by the URL box, off-screen by then.
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [format, setFormat] = useState("best");
  const [downloadSubs, setDownloadSubs] = useState(false);
  const [subLang, setSubLang] = useState("en");
  const [subFormatSrt, setSubFormatSrt] = useState(true);
  const [subFormatTxt, setSubFormatTxt] = useState(true);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStatus, setDownloadStatus] = useState("");
  const [completedDownload, setCompletedDownload] = useState<DownloadResult | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const [transcribe, setTranscribe] = useState(false);
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (isDeployed !== false) return;
    fetch("/api/settings")
      .then((res) => res.json())
      .then((data: KeyStatus) => setKeyStatus(data))
      .catch(() => setKeyStatus(null));
  }, [isDeployed]);

  const saveApiKey = async () => {
    const key = apiKeyInput.trim();
    if (!key) return;
    setSavingKey(true);
    setKeyError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ openaiApiKey: key }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save API key");
      setKeyStatus((prev) => ({
        hasKey: true,
        maskedKey: data.maskedKey,
        source: "file",
        configPath: prev?.configPath || "",
      }));
      setApiKeyInput("");
      setEditingKey(false);
    } catch (err: unknown) {
      setKeyError(err instanceof Error ? err.message : "Failed to save API key");
    } finally {
      setSavingKey(false);
    }
  };

  const removeApiKey = async () => {
    setKeyError(null);
    try {
      await fetch("/api/settings", { method: "DELETE" });
      setKeyStatus((prev) => ({
        hasKey: false,
        maskedKey: null,
        source: "none",
        configPath: prev?.configPath || "",
      }));
      setEditingKey(true);
    } catch {
      setKeyError("Failed to remove API key");
    }
  };

  const estimatedCost = videoInfo?.duration
    ? (videoInfo.duration / 60) * TRANSCRIBE_USD_PER_MINUTE
    : 0;

  const needsApiKey = transcribe && !keyStatus?.hasKey;

  const manualSubs = videoInfo?.subtitles ?? [];
  const autoCaptions = videoInfo?.automatic_captions ?? [];
  const hasExistingCaptions = manualSubs.length > 0 || autoCaptions.length > 0;

  // A language present in both lists would give the Select two items with the
  // same value, and Radix renders every match — showing e.g. "EnglishEnglish".
  const autoOnlyCaptions = autoCaptions.filter((lang) => !manualSubs.includes(lang));

  /** Best existing caption track: prefer English, and manual over auto-generated. */
  const preferredCaptionLang =
    (manualSubs.includes("en") && "en") ||
    manualSubs[0] ||
    (autoCaptions.includes("en") && "en") ||
    autoCaptions[0] ||
    "en";

  const startDownload = () => {
    // Transcription costs money, so always confirm the estimate first.
    if (transcribe) setConfirmOpen(true);
    else handleDownload();
  };

  const confirmTranscribe = () => {
    setConfirmOpen(false);
    handleDownload();
  };

  /** Take YouTube's existing captions instead — free, instant, no API call. */
  const useExistingCaptions = () => {
    setConfirmOpen(false);
    setTranscribe(false);
    setDownloadSubs(true);
    setSubLang(preferredCaptionLang);
    handleDownload({
      transcribe: false,
      writeSubtitles: true,
      subtitleLangs: preferredCaptionLang,
    });
  };

  const fetchInfo = async () => {
    if (!url.trim()) return;
    setError(null);
    setDownloadError(null);
    setVideoInfo(null);

    setIsLoadingInfo(true);

    try {
      const res = await fetch("/api/info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(res.ok ? "Invalid response from server" : `Server error (${res.status})`);
      }
      if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
      setVideoInfo(data);
      // Warn if YouTube returned incomplete data (likely IP blocked)
      if (!data.title && !data.duration) {
        setError("YouTube returned limited data — this server's IP may be blocked. Downloads may fail.");
      }
      // Set default subtitle language
      const allLangs = [...(data.subtitles || []), ...(data.automatic_captions || [])];
      if (allLangs.includes("en")) {
        setSubLang("en");
      } else if (allLangs.length > 0) {
        setSubLang(allLangs[0]);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to fetch video info");
    } finally {
      setIsLoadingInfo(false);
    }
  };

  const handleDownload = async (overrides: DownloadOverrides = {}) => {
    if (!url.trim()) return;
    setError(null);
    setDownloadError(null);
    setWarning(null);
    setIsDownloading(true);
    setDownloadProgress(0);
    setDownloadStatus("Starting download...");

    const controller = new AbortController();
    downloadAbortRef.current = controller;

    try {
      const res = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          format,
          writeSubtitles: overrides.writeSubtitles ?? downloadSubs,
          subtitleLangs: overrides.subtitleLangs ?? subLang,
          subFormatSrt,
          subFormatTxt,
          transcribe: overrides.transcribe ?? (transcribe && Boolean(keyStatus?.hasKey)),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const text = await res.text();
        throw new Error(text || `Server error (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let downloadResult: DownloadResult | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const data = JSON.parse(line.slice(6));

          if (data.type === "status") {
            setDownloadStatus(data.message);
          } else if (data.type === "progress") {
            const pct = data.fragment_count
              ? Math.round((data.fragment_index / data.fragment_count) * 100)
              : 0;
            setDownloadProgress(pct);
            setDownloadStatus(
              `Downloading fragment ${data.fragment_index}/${data.fragment_count}`
            );
          } else if (data.type === "transcribe") {
            setDownloadProgress(100);
            const part = data.chunks > 1 ? ` (part ${data.chunk}/${data.chunks})` : "";
            setDownloadStatus(
              data.preview ? `Transcribing${part}: …${data.preview}` : `Transcribing${part}...`
            );
          } else if (data.type === "warning") {
            // Subtitles and transcription can each fail in the same download.
            setWarning((prev) => (prev ? `${prev} ${data.message}` : data.message));
          } else if (data.type === "done") {
            setDownloadProgress(100);
            setDownloadStatus("Saving files...");
            downloadResult = data;
          } else if (data.type === "error") {
            throw new Error(data.error);
          }
        }
      }

      if (downloadResult && downloadResult.files.length > 0) {
        setCompletedDownload(downloadResult);
      } else {
        throw new Error("The download stopped before it finished. Please try again.");
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // User cancelled
      } else {
        setDownloadError(err instanceof Error ? err.message : "Download failed");
      }
    } finally {
      downloadAbortRef.current = null;
      setIsDownloading(false);
      setDownloadProgress(0);
      setDownloadStatus("");
    }
  };

  const cancelDownload = () => {
    downloadAbortRef.current?.abort();
  };

  const resetAll = () => {
    setUrl("");
    setVideoInfo(null);
    setError(null);
    setDownloadError(null);
    setWarning(null);
  };

  if (isDeployed === null) return null; // Loading
  if (isDeployed) return <LandingPage />;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-4 md:p-8 bg-gradient-to-b from-background to-muted/30">
      <div className="w-full max-w-2xl animate-in fade-in slide-in-from-bottom-4 duration-500">
        <Card className="w-full shadow-lg border-border/60">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-center gap-3 mb-1">
              <Image
                src="/ytgrabber-logo.svg"
                alt="YT Grabber Logo"
                width={36}
                height={36}
              />
              <CardTitle className="text-2xl md:text-3xl tracking-tight">
                YT Grabber
              </CardTitle>
            </div>
            <CardDescription className="text-center text-sm">
              Download YouTube videos and subtitles
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* URL Input */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Input
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isLoadingInfo) fetchInfo();
                  }}
                  className="font-mono text-sm pr-8"
                />
                {url && (
                  <button
                    onClick={resetAll}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                    type="button"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  </button>
                )}
              </div>
              <Button
                onClick={fetchInfo}
                disabled={isLoadingInfo || !url.trim()}
                variant="outline"
                className="shrink-0 min-w-[70px]"
              >
                {isLoadingInfo ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Grab"
                )}
              </Button>
            </div>

            {/* Sample Videos */}
            {!videoInfo && <div className="flex flex-wrap gap-1.5">
              {sampleVideos.map((video) => (
                <button
                  key={video.url}
                  onClick={() => setUrl(video.url)}
                  className="text-xs px-2.5 py-1 rounded-full border border-border/60 hover:bg-accent hover:text-accent-foreground hover:border-border transition-all text-muted-foreground cursor-pointer"
                >
                  {video.label}
                </button>
              ))}
            </div>}

            {/* Error */}
            {error && (
              <div className="bg-destructive/10 text-destructive text-sm p-3 rounded-lg border border-destructive/20 animate-in fade-in slide-in-from-top-2 duration-300">
                {error}
              </div>
            )}

            {/* Video Info */}
            {videoInfo && (
              <div className="animate-in fade-in slide-in-from-bottom-3 duration-400">
                <Card className="flex-row items-start gap-4 p-3 border-border/50 shadow-sm">
                  <a
                    href={`https://www.youtube.com/watch?v=${videoInfo.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block relative aspect-video w-44 shrink-0 overflow-hidden rounded-lg group"
                  >
                    <img
                      src={`https://img.youtube.com/vi/${videoInfo.id}/maxresdefault.jpg`}
                      alt={videoInfo.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/20 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                      <div className="w-9 h-9 rounded-full bg-black/70 group-hover:bg-red-600 transition-colors flex items-center justify-center">
                        <svg className="w-4 h-4 text-white ml-0.5" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      </div>
                    </div>
                  </a>
                  <CardContent className="p-0 min-w-0 flex-1 space-y-2">
                    <h3 className="font-semibold text-base leading-snug">
                      {videoInfo.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {videoInfo.uploader && (
                        <span className="bg-muted px-2 py-0.5 rounded-md">{videoInfo.uploader}</span>
                      )}
                      {videoInfo.duration > 0 && (
                        <span className="bg-muted px-2 py-0.5 rounded-md">{formatDuration(videoInfo.duration)}</span>
                      )}
                      {videoInfo.view_count > 0 && (
                        <span className="bg-muted px-2 py-0.5 rounded-md">{formatViewCount(videoInfo.view_count)}</span>
                      )}
                    </div>

                    {(videoInfo.subtitles.length > 0 ||
                      videoInfo.automatic_captions.length > 0) && (
                      <div className="text-xs text-muted-foreground/80 space-y-0.5 pt-1 border-t border-border/40">
                        <p>
                          <span className="text-muted-foreground">Subtitles:</span>{" "}
                          {videoInfo.subtitles.length > 0
                            ? videoInfo.subtitles.join(", ")
                            : "none"}
                        </p>
                        <p>
                          <span className="text-muted-foreground">Auto captions:</span>{" "}
                          {videoInfo.automatic_captions.length > 0
                            ? videoInfo.automatic_captions.slice(0, 10).join(", ")
                            : "none"}
                          {videoInfo.automatic_captions.length > 10 &&
                            ` +${videoInfo.automatic_captions.length - 10} more`}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Download Options */}
            {videoInfo && (
              <div className="animate-in fade-in slide-in-from-bottom-3 duration-400 delay-100 fill-both">
                <Card className="py-0 border-border/50 shadow-sm">
                  <CardContent className="p-5 space-y-4">
                    <h3 className="text-sm font-semibold tracking-tight">Download Options</h3>

                    {/* Video Quality */}
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Video Quality</Label>
                      <Select value={format} onValueChange={setFormat}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="best">Best (720p)</SelectItem>
                          <SelectItem value="720p">720p</SelectItem>
                          <SelectItem value="360p">360p</SelectItem>
                          <SelectItem value="144p">144p</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Subtitles */}
                    {(videoInfo.subtitles.length > 0 || videoInfo.automatic_captions.length > 0) && (
                      <div className="space-y-3 pt-1 border-t border-border/40">
                        <div className="flex items-center gap-2 pt-2">
                          <Checkbox
                            id="download-subs"
                            checked={downloadSubs}
                            onCheckedChange={(checked) => setDownloadSubs(checked === true)}
                          />
                          <Label htmlFor="download-subs" className="text-sm cursor-pointer font-normal">
                            Download subtitles
                          </Label>
                        </div>

                        {downloadSubs && (
                          <div className="space-y-3 pl-6">
                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1.5">
                                <Label className="text-xs text-muted-foreground">Language</Label>
                                <Select value={subLang} onValueChange={setSubLang}>
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent className="max-h-60">
                                    {videoInfo.subtitles.length > 0 && (
                                      <SelectGroup>
                                        <SelectLabel>Manual subtitles</SelectLabel>
                                        {videoInfo.subtitles.map(lang => (
                                          <SelectItem key={`sub-${lang}`} value={lang}>{langLabel(lang)}</SelectItem>
                                        ))}
                                      </SelectGroup>
                                    )}
                                    {autoOnlyCaptions.length > 0 && (
                                      <SelectGroup>
                                        <SelectLabel>Auto-generated captions</SelectLabel>
                                        {autoOnlyCaptions.map(lang => (
                                          <SelectItem key={`auto-${lang}`} value={lang}>{langLabel(lang)}</SelectItem>
                                        ))}
                                      </SelectGroup>
                                    )}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1.5">
                                <Label className="text-xs text-muted-foreground">Formats</Label>
                                <div className="flex items-center gap-4 h-9">
                                  <div className="flex items-center gap-1.5">
                                    <Checkbox
                                      id="sub-srt"
                                      checked={subFormatSrt}
                                      onCheckedChange={(checked) => setSubFormatSrt(checked === true)}
                                    />
                                    <Label htmlFor="sub-srt" className="text-sm cursor-pointer font-normal">SRT</Label>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <Checkbox
                                      id="sub-txt"
                                      checked={subFormatTxt}
                                      onCheckedChange={(checked) => setSubFormatTxt(checked === true)}
                                    />
                                    <Label htmlFor="sub-txt" className="text-sm cursor-pointer font-normal">TXT</Label>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Transcription */}
                    <div className="space-y-3 pt-1 border-t border-border/40">
                      <div className="flex items-center gap-2 pt-2">
                        <Checkbox
                          id="transcribe"
                          checked={transcribe}
                          onCheckedChange={(checked) => setTranscribe(checked === true)}
                        />
                        <Label htmlFor="transcribe" className="text-sm cursor-pointer font-normal">
                          Transcribe to Markdown
                        </Label>
                        <span className="ml-auto text-[11px] text-muted-foreground/70 font-mono">
                          gpt-transcribe
                        </span>
                      </div>

                      {transcribe && (
                        <div className="space-y-3 pl-6">
                          {hasExistingCaptions && (
                            <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
                              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                              <span>
                                This video already has{" "}
                                {manualSubs.length > 0 ? "subtitles" : "auto-generated captions"}
                                {" "}on YouTube — downloading those is free and instant. You&apos;ll
                                be asked to confirm before anything is billed.
                              </span>
                            </div>
                          )}
                          {keyStatus?.hasKey && !editingKey ? (
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <Check className="h-3.5 w-3.5 text-green-600 dark:text-green-500 shrink-0" />
                              <span className="text-muted-foreground">
                                API key {keyStatus.maskedKey}
                                {keyStatus.source === "env" && " (from OPENAI_API_KEY)"}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditingKey(true)}
                                className="text-xs underline underline-offset-2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                              >
                                Change
                              </button>
                              {keyStatus.source === "file" && (
                                <button
                                  type="button"
                                  onClick={removeApiKey}
                                  className="text-xs underline underline-offset-2 text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              <Label className="text-xs text-muted-foreground">OpenAI API key</Label>
                              <div className="flex gap-2">
                                <Input
                                  type="password"
                                  placeholder="sk-..."
                                  value={apiKeyInput}
                                  autoComplete="off"
                                  spellCheck={false}
                                  onChange={(e) => setApiKeyInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && !savingKey) saveApiKey();
                                  }}
                                  className="font-mono text-sm"
                                />
                                <Button
                                  onClick={saveApiKey}
                                  disabled={savingKey || !apiKeyInput.trim()}
                                  variant="outline"
                                  className="shrink-0 min-w-[70px]"
                                >
                                  {savingKey ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
                                </Button>
                              </div>
                            </div>
                          )}

                          {keyError && (
                            <p role="alert" className="text-xs text-destructive">{keyError}</p>
                          )}

                          <div className="flex items-start gap-2 text-xs text-muted-foreground/80 bg-muted/40 rounded-lg p-2.5">
                            <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                            <span>
                              Your key is stored locally on this computer only
                              {keyStatus?.configPath ? ` (${keyStatus.configPath})` : ""}, and is sent
                              only to OpenAI when transcribing. It is never sent to this app&apos;s
                              website or any other server.
                            </span>
                          </div>

                          {estimatedCost > 0 && (
                            <p className="text-xs text-muted-foreground/70">
                              Estimated cost ~${estimatedCost.toFixed(2)} for{" "}
                              {formatDuration(videoInfo.duration)} of audio, billed by OpenAI at $
                              {TRANSCRIBE_USD_PER_MINUTE}/min.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

          </CardContent>

          <CardFooter className="flex flex-col gap-2.5 pt-0">
            {downloadError && (
              <div
                role="alert"
                className="flex w-full items-start gap-2 bg-destructive/10 text-destructive text-sm p-3 rounded-lg border border-destructive/20 animate-in fade-in duration-300"
              >
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{downloadError}</span>
              </div>
            )}

            {/* Non-fatal warning — the download itself still succeeded */}
            {warning && (
              <div className="flex w-full items-start gap-2 bg-amber-500/10 text-amber-700 dark:text-amber-400 text-sm p-3 rounded-lg border border-amber-500/20 animate-in fade-in slide-in-from-top-2 duration-300">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{warning}</span>
              </div>
            )}

            {/* Download button */}
            {videoInfo && !isDownloading && !completedDownload && (
              <div className="w-full space-y-2">
                <Button
                  onClick={startDownload}
                  className="w-full"
                  size="lg"
                  disabled={needsApiKey}
                >
                  <Download className="h-4 w-4" />
                  {transcribe ? "Download & Transcribe" : "Download"}
                </Button>
                {needsApiKey && (
                  <p className="text-xs text-center text-muted-foreground">
                    Add your OpenAI API key above to transcribe, or uncheck it to just download.
                  </p>
                )}
              </div>
            )}

            {/* Progress */}
            {isDownloading && (
              <div className="w-full space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{downloadStatus}</span>
                  <span>{downloadProgress}%</span>
                </div>
                <Progress value={downloadProgress} />
                <Button
                  onClick={cancelDownload}
                  className="w-full"
                  size="lg"
                  variant="outline"
                >
                  Cancel Download
                </Button>
              </div>
            )}

            {/* Completed download */}
            {completedDownload && (
              <div className="w-full space-y-3 animate-in fade-in slide-in-from-bottom-3 duration-400">
                <div className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-400">
                  <Check className="h-4 w-4" />
                  Saved to ~/Downloads/ytgrabber
                </div>
                <div className="space-y-1">
                  {completedDownload.files.map((file) => {
                    const Icon = fileTypeIcon[file.type];
                    return (
                      <div
                        key={file.name}
                        className="flex items-center gap-3 py-2 px-3 rounded-lg bg-muted/40 text-sm"
                      >
                        <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="truncate flex-1">{file.name}</span>
                        <span className="text-xs text-muted-foreground shrink-0">
                          {formatFileSize(file.size)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <Button
                  onClick={() => {
                    fetch("/api/open-folder", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ dir: completedDownload.downloadDir }),
                    });
                  }}
                  className="w-full"
                  variant="outline"
                >
                  <FolderOpen className="h-4 w-4" />
                  Open in Finder
                </Button>
              </div>
            )}

            <Button
              onClick={() => {
                resetAll();
                setCompletedDownload(null);
              }}
              className="w-full"
              variant="outline"
              disabled={isDownloading || isLoadingInfo}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Cost confirmation — transcription is billed, so never start it silently */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {hasExistingCaptions
                ? "This video already has captions"
                : "Transcribe with OpenAI?"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                {hasExistingCaptions && (
                  <p>
                    YouTube already provides{" "}
                    {manualSubs.length > 0 ? (
                      <strong className="text-foreground font-medium">
                        subtitles in {manualSubs.length} language
                        {manualSubs.length === 1 ? "" : "s"}
                      </strong>
                    ) : (
                      <strong className="text-foreground font-medium">
                        auto-generated captions in {autoCaptions.length} language
                        {autoCaptions.length === 1 ? "" : "s"}
                      </strong>
                    )}{" "}
                    for this video. Downloading them is free and instant —{" "}
                    <strong className="text-foreground font-medium">
                      {langLabel(preferredCaptionLang)}
                    </strong>{" "}
                    will be saved as SRT and plain text.
                  </p>
                )}

                <div className="rounded-lg border border-border/60 bg-muted/40 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-4">
                    <span>Estimated cost</span>
                    <span className="font-medium text-foreground tabular-nums">
                      {formatCost(estimatedCost)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span>Audio length</span>
                    <span className="tabular-nums">
                      {videoInfo?.duration ? formatDuration(videoInfo.duration) : "unknown"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span>Rate</span>
                    <span className="tabular-nums">${TRANSCRIBE_USD_PER_MINUTE}/min</span>
                  </div>
                </div>

                <p className="text-xs">
                  Billed by OpenAI to your own account. The estimate is based on the video&apos;s
                  duration; the final charge comes from OpenAI.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {hasExistingCaptions && (
              <AlertDialogAction asChild>
                <Button variant="outline" onClick={confirmTranscribe}>
                  Transcribe · {formatCost(estimatedCost)}
                </Button>
              </AlertDialogAction>
            )}
            <AlertDialogAction
              onClick={hasExistingCaptions ? useExistingCaptions : confirmTranscribe}
            >
              {hasExistingCaptions
                ? "Use free captions"
                : `Transcribe · ${formatCost(estimatedCost)}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="mt-5 mb-2 flex items-center gap-2 text-sm text-muted-foreground/70">
        <a
          href="https://github.com/harrywang/ytgrabber"
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground transition-colors"
          aria-label="View source on GitHub"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
        </a>
        <span>
          Made by{" "}
          <a
            href="https://harrywang.me/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2"
          >
            Harry Wang
          </a>
          {" "}using{" "}
          <a
            href="https://github.com/harrywang/ytgrab"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2"
          >
            ytgrab
          </a>
          {" "}· v{process.env.NEXT_PUBLIC_APP_VERSION}
        </span>
      </div>
    </div>
  );
}

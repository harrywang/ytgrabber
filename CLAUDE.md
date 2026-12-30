# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Run Commands

```bash
# Web dev server
pnpm dev                    # http://localhost:3000

# Production build
pnpm build

# Desktop app (dev mode)
STANDALONE=true pnpm build && pnpm electron:prepare && npx electron .

# Desktop app (distributable)
STANDALONE=true pnpm electron:build:mac     # macOS DMG (x64 + arm64)
STANDALONE=true pnpm electron:build:win     # Windows NSIS exe

# Release (triggers GitHub Actions to build both platforms)
git tag v0.x.x && git push origin v0.x.x
```

## Architecture

**Hybrid Electron + Next.js desktop app.** Electron spawns a Next.js standalone server as a utility process, then loads `http://127.0.0.1:PORT` in a BrowserWindow. Runs locally to avoid YouTube's datacenter IP blocking.

### Key Flow

1. `electron/main.mjs` → starts Next.js server from `electron/server/server.js`
2. Frontend (`src/app/page.tsx`) → single-page app with URL input, video preview, download options
3. `POST /api/info` → calls `YtGrab.getInfo()` for video metadata + subtitle languages
4. `POST /api/download` → calls `YtGrab.download()`, streams progress via SSE, saves to `~/Downloads/ytgrabber/`; optionally transcribes afterwards
5. `POST /api/open-folder` → opens download directory in Finder/Explorer
6. `GET/POST/DELETE /api/settings` → manages the locally stored OpenAI API key

### YouTube access (patched ytgrab)

`patches/ytgrab@0.4.0.patch` changes ytgrab's compiled `dist/`; drop it once a ytgrab
release contains the same fix. What it relies on:

- **Player API calls must carry the watch page's visitor ID**, or YouTube answers
  "Sign in to confirm you're not a bot" with no formats.
- **The `visionos` client's HLS streams are the ones that download completely.** Direct
  (non-HLS) URLs often return 403, sometimes only after the first ~1 MB, so a format being
  listed does not mean it downloads. Test with a full download.
- That HLS has separate audio, so ytgrab merges it with FFmpeg (`ffmpegLocation`). FFmpeg is
  needed for normal downloads now, not just transcription.
- Subtitle links are listed once per client and some are dead; ytgrab tries each and rejects
  error pages. The route only post-processes `info.__subtitle_files`, never the whole folder.
  Machine-translated captions are often rate-limited (HTTP 429), which surfaces as a warning.
- If downloads break again, compare the clients in current yt-dlp's `youtube/_base.py`.

Download failures go through `describeDownloadError()` and render beside the Download button
(`downloadError`), not in the top `error` box, which is scrolled off-screen by then.

### Transcription

Opt-in per download, and **never billed without an explicit confirmation**. The Download
button routes through `startDownload()`, which opens an `AlertDialog` showing the cost
estimate whenever `transcribe` is on. When the video already has captions the dialog
makes **Use free captions** the primary action and demotes transcription to secondary.

Dialog choices are passed to `handleDownload()` as a `DownloadOverrides` argument rather
than via `setState` — React state updates are async, so a choice made in the dialog would
otherwise be lost on the same tick. `runTranscription()` in the download route: reuse the downloaded
file if it has an audio track, otherwise fetch an audio stream separately → extract
16 kHz mono 32 kbps MP3 → split if over OpenAI's 25 MB limit → `gpt-transcribe` →
write `<video basename>.md` with YAML frontmatter.

Constraints worth knowing before changing this code:

- **YouTube's adaptive formats are video-only.** Downloads prefer formats with sound but can
  still fall back to a silent one, so `hasAudioStream()` gates whether the downloaded file can be reused.
- **ytgrab cannot reliably download DASH audio-only streams** (they `ECONNRESET`).
  `audioSourceCandidates()` therefore ranks streams cheapest-first and the caller
  falls through to progressive muxed formats on failure.
- **`fs.createReadStream` uploads fail** with `APIConnectionError` under Node's fetch.
  Use `toFile(fs.readFileSync(...))` — chunks are capped at ~24 MB so buffering is fine.
- Transcription errors emit an SSE `warning`, never a fatal `error`; a failed transcript
  must not discard a successful download.
- **A language can appear in both `subtitles` and `automatic_captions`.** Two `SelectItem`s
  sharing a value make Radix render every match ("EnglishEnglish"), so the auto-caption
  group is filtered against the manual list.
- `AlertDialogAction`/`Cancel` skip `buttonVariants()` when `asChild` is set: Radix's Slot
  concatenates classNames without tailwind-merge, so injected variants collide with the
  child's. `AlertDialogFooter` is `flex-wrap` because `AlertDialogContent` is a grid and an
  unwrappable button row would widen the column past the dialog's `max-w`.

The API key lives in `~/.ytgrabber/config.json` (mode `0600`), not localStorage — the
Electron shell picks a free port at launch, so the page origin changes between runs.
`GET /api/settings` returns a masked key only; the raw key never goes back to the client.

### Standalone Build Pipeline

`pnpm build` → `scripts/prepare-electron.mjs` → `electron-builder`

The prepare script is critical: it copies Next.js standalone output to `electron/server/`, hoists pnpm's `.pnpm` virtual store into flat `node_modules/`, resolves all symlinks, prunes unused packages, and copies `ytgrab/vendor/` (solver scripts loaded via `fs.readFileSync` at runtime — not traced by Next.js bundler).

`@ffmpeg-installer` **must stay in the prune list**: Next traces in a ~35-70 MB binary for
the build host's arch, which is both duplicated and wrong for cross-arch builds.

### FFmpeg bundling

`electron/after-pack.mjs` copies the binary for the target platform/arch from
`@ffmpeg-installer/<platform>-<arch>` into `Resources/ffmpeg/`. It runs once per arch and
before code signing, which is what lets `mac.binaries` sign it — required under hardened
runtime. `electron/main.mjs` passes the path to the server as `FFMPEG_PATH`; in dev it
points at `node_modules` instead. `resolveFfmpeg()` falls back to system `ffmpeg` on PATH.

Adding a build target means adding the matching `@ffmpeg-installer` devDependency.

### macOS signing

`scripts/sign-mac.mjs` replaces electron-builder's signer, which fails when two certificates
share a name. Set `CSC_NAME` to a certificate's SHA-1 fingerprint to choose one. A machine
without a certificate gets an ad-hoc arm64 build and an unsigned x64 build.

### Auto-update

`electron/updater.mjs` (main process only) uses electron-updater with GitHub releases.
`prepare-electron.mjs` bundles it to `electron/vendor/`, because `electron-builder.yml`
excludes `node_modules`. Background failures are only logged; manual checks and restarts
always report the result.

- macOS updates install from the **zip**, not the DMG, and need a signed app.
- `latest-mac.yml` and `latest.yml` must be in the release. The workflow publishes all files
  in one job, so apps never see a release missing their platform.
- Notarization runs only when the `APPLE_*` variables are set, i.e. in the workflow, which
  fails if the app isn't notarized.
- To test locally, copy `electron-builder.yml`, switch `publish` to `provider: generic` with a
  local `url` and change `appId`, then build two versions from it (`-c.extraMetadata.version=…`)
  and serve the newer build's output.

### Deployed vs Local Mode

`src/app/page.tsx` detects hostname: on non-localhost, renders a landing page directing users to download the desktop app. On localhost/127.0.0.1, renders the full download UI.

## Key Dependencies

- **ytgrab** (`npm:ytgrab`) — YouTube video/subtitle downloader. Provides `YtGrab` class. Its `vendor/yt.solver.core.js` must be present at runtime for n-parameter solving. The prepare script handles copying this. Transmuxes MPEG-TS to MP4 in pure JS via `@invintusmedia/tomp4` when audio is already muxed in; separate audio is merged with FFmpeg.
- **openai** — transcription client. Bundled inline into the Next.js server chunk, so it does not appear in `electron/server/node_modules/`.
- **@ffmpeg-installer/{darwin-arm64,darwin-x64,win32-x64}** — devDependencies holding the per-platform FFmpeg binaries, used to merge audio and video and to prepare transcription audio. pnpm skips their `chmod` postinstall, so the exec bit is set in `after-pack.mjs` and `resolveFfmpeg()`.

## Important Patterns

- `next.config.ts`: `output: "standalone"` is conditional on `STANDALONE=true` env var. Vercel needs default output; Electron needs standalone.
- API download route uses `ReadableStream` with SSE (`text/event-stream`) for real-time progress.
- Subtitle post-processing (SRT→TXT conversion, format filtering) happens in the download API route, not in ytgrab.
- Language codes mapped to full names using `Intl.DisplayNames` with a fallback map for obscure codes.
- Cross-platform: `electron:clean` script uses Node.js instead of `rm -rf`. Workflow sets `STANDALONE` via env, not shell prefix.

# YT Grabber

A desktop app to download YouTube videos and subtitles. Built with Electron, Next.js, and [ytgrab](https://github.com/harrywang/ytgrab).

## Features

- Paste a YouTube URL to preview video info (title, thumbnail, duration, views)
- Watch video preview with clickable thumbnail
- Download videos up to 720p as proper MP4 files
- Download subtitles (manual or auto-generated) in SRT and/or plain text formats
- Choose from 150+ subtitle languages with full language names
- Transcribe a video to Markdown with OpenAI's `gpt-transcribe` (bring your own API key)
- Real-time download progress bar
- Files saved to `~/Downloads/ytgrabber/` with "Open in Finder" button
- Built-in sample YouTube URLs for quick testing

## Transcription

Tick **Transcribe to Markdown** in the download options to get a `.md` transcript
alongside the video, produced by OpenAI's
[`gpt-transcribe`](https://developers.openai.com/api/docs/models/gpt-transcribe) model.

You need your own [OpenAI API key](https://platform.openai.com/api-keys). Paste it
into the app once and it is saved to `~/.ytgrabber/config.json` (permissions `0600`).
The `OPENAI_API_KEY` environment variable is used as a fallback if no key is saved.

**Your key stays on your computer.** It is stored locally, sent only to OpenAI when
you transcribe, and never sent to this app's website or any other server.

### Nothing is billed without confirmation

Clicking **Download & Transcribe** opens a confirmation window first, showing the
estimated cost, the audio length, and the rate ($0.0045 per minute, about $0.27 per
hour). Nothing is sent to OpenAI until you confirm.

If YouTube already has subtitles or auto-generated captions for the video, the window
says so and offers **Use free captions** as the default — those are free, instant, and
saved as SRT plus plain text. Paid transcription stays available as a secondary choice
for videos whose captions are missing or poor.

How it works: the app extracts 16 kHz mono audio with the bundled FFmpeg, splits it
if it would exceed OpenAI's 25 MB upload limit (roughly every 100 minutes), and
writes a Markdown file with YAML frontmatter (title, channel, URL, duration, model)
plus the transcript in paragraphs. If the video quality you picked is a video-only
stream, the app fetches the smallest audio stream separately.

Transcription failures are reported as a warning and never lose your download.

## Install

Download the latest release from the [Releases](https://github.com/harrywang/ytgrabber/releases) page:

- **macOS**: `YTGrabber-x.x.x.dmg` (Intel) or `YTGrabber-x.x.x-arm64.dmg` (Apple Silicon)
- **Windows**: `YTGrabber-Setup-x.x.x.exe`

### Updates

From 0.1.6, YTGrabber checks for new versions when it opens, downloads them in the background and offers to restart. You can also use **Check for Updates…** in the YTGrabber menu (macOS) or Help menu (Windows). To update from 0.1.5 or earlier, download the new version once by hand.

### macOS: "Not Opened" warning (0.1.5 and earlier)

Versions before 0.1.6 are not notarized with Apple, so macOS shows a warning the first time you open it. To fix this:

1. Open **System Settings → Privacy & Security**
2. Scroll down to the Security section
3. Click **Open Anyway** next to the YTGrabber message
4. Or run this command in Terminal:
   ```bash
   xattr -cr /Applications/YTGrabber.app
   ```

## Development

### Run as web app

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Run as desktop app (dev mode)

```bash
STANDALONE=true pnpm build && pnpm electron:prepare && npx electron .
```

### Build desktop app for distribution

```bash
# macOS
STANDALONE=true pnpm electron:build:mac

# Windows (PowerShell)
$env:STANDALONE="true"; pnpm electron:build:win
```

Output goes to `dist-electron/`.

### Code signing (macOS)

The macOS build requires an Apple Developer account ($99/year). Add these secrets to the GitHub repo (Settings → Secrets → Actions):

| Secret | How to get it |
|--------|---------------|
| `CERTIFICATE_P12` | Open Keychain Access → find your **Developer ID Application** certificate → right-click → Export → save as `.p12` → run `base64 -i certificate.p12 \| pbcopy` → paste |
| `CERTIFICATE_PASSWORD` | The password you set when exporting the `.p12` file |
| `APPLE_ID` | Your Apple ID email (e.g. `you@example.com`) |
| `APPLE_TEAM_ID` | Found at [developer.apple.com/account](https://developer.apple.com/account) → Membership → Team ID |
| `APPLE_APP_SPECIFIC_PASSWORD` | Generate at [appleid.apple.com](https://appleid.apple.com/account/manage) → Sign-In and Security → App-Specific Passwords |

If you don't have a Developer ID certificate yet:
1. Go to [developer.apple.com/account/resources/certificates](https://developer.apple.com/account/resources/certificates/list)
2. Click **+** → select **Developer ID Application** → follow the steps
3. Download and double-click to install in Keychain Access

### Release

Push a version tag to trigger the GitHub Actions release workflow:

```bash
git tag v0.1.0
git push origin v0.1.0
```

The tag must match the version in `package.json`. This builds the macOS app (signed and notarized) and the Windows installer, then publishes them together. Installed apps update to it automatically.

To try a build first, push a tag like `v0.1.6-rc.1`: it creates a draft release that only maintainers can see.

## Tech Stack

- [Electron](https://www.electronjs.org/) for desktop packaging
- [Next.js](https://nextjs.org/) 16 with App Router (standalone mode)
- [React](https://react.dev/) 19
- [TypeScript](https://www.typescriptlang.org/) 6
- [Tailwind CSS](https://tailwindcss.com/) 4
- [shadcn/ui](https://ui.shadcn.com/) components
- [ytgrab](https://github.com/harrywang/ytgrab) for YouTube downloading

## How It Works

1. Paste a YouTube URL and click **Grab** to fetch video info
2. Choose video quality (720p, 360p, 144p)
3. Optionally enable subtitle download, pick a language and format (SRT/TXT)
4. Click **Download** — files save to `~/Downloads/ytgrabber/`
5. Click **Open in Finder** to view downloaded files

## Credits

- Logo from [SVG Repo](https://www.svgrepo.com/svg/404660/youtube-video-movie-film-multimedia-social-media)
- Video downloading powered by [ytgrab](https://github.com/harrywang/ytgrab)

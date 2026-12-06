# AudioSnap

> **Extract audio from supported web videos — right from your browser.**

AudioSnap is a Chrome **Manifest V3** extension that detects HTML5 `<video>`
elements on the page you're viewing, downloads the media **locally**, extracts
and (optionally) trims the audio with **FFmpeg compiled to WebAssembly**, and
lets you preview and download it as MP3 / M4A / OGG / WAV.

No servers. No uploads. Every byte stays on your machine.

![Popup — main screen](docs/screenshots/main.png)
![Popup — extraction options & trim](docs/screenshots/extract.png)
![Popup — audio ready](docs/screenshots/result.png)

> Screenshot placeholders — drop real captures in `docs/screenshots/`.

---

## Features

- 🔍 **Detect** HTML5 `<video>` elements on the active tab, including inside
  iframes and open shadow roots.
- 🏷️ **Metadata**: duration, dimensions, source host, thumbnails (when the
  page allows canvas access), and an honest support badge per video.
- ⚙️ **Real conversion** (FFmpeg/WASM): demux → decode → trim → re-encode.
  Never a renamed file.
- ✂️ **Trimming** with start/end sliders and numeric inputs.
- 🎚️ **Formats & quality**: MP3 (128–320 kbps), M4A/AAC, OGG/Vorbis, WAV.
- ▶️ **In-popup preview** with player + rendered waveform.
- ⬇️ **Download** via `chrome.downloads` with customizable file name.
-  **Dark / light / system** theme, rounded-card UI, subtle motion.
- 🧾 **History** (metadata only), toast notifications, full state handling:
  scanning / empty / error / unsupported / processing / success.
- 🛡️ **Survives popup closes**: processing continues in an offscreen document;
  state is restored when you reopen.

## Honest scope — what is supported

| Media type | v1 support |
|---|---|
| `<video>` with a direct file URL, same-origin | ✅ full pipeline |
| Direct file URL on a CORS-enabled CDN (e.g. many sample-video hosts) | ✅ full pipeline |
| Direct file URL, cross-origin **without** CORS | ❌ detected, explained (extension ships with zero host permissions on purpose) |
| MSE / `blob:` players (YouTube, hls.js, dash.js) | ❌ detected, explained |
| HLS `.m3u8` / DASH `.mpd` manifests | ❌ detected, explained |
| DRM / EME protected media | ❌ detected, explained — **never bypassed** |
| Live streams | ❌ detected, explained |

The point is not "works everywhere" — it's that AudioSnap **tells you exactly
why** when it can't help, and never fakes success.

## Technology stack

- **React 18 + Vite 5** (popup UI)
- **Vanilla JS** content script & service worker (self-contained classic scripts)
- **Chrome Manifest V3**: `activeTab`, `scripting`, `downloads`, `offscreen`, `storage`
- **FFmpeg/WASM**: `@ffmpeg/ffmpeg` 0.12 + `@ffmpeg/core` (ESM build), lazy-loaded

## Architecture

```
┌────────────┐   chrome.scripting    ┌──────────────┐  CS_SCAN/CS_FETCH  ┌───────────────┐
│   Popup    │ ────executeScript───▶ │   Page tab   │ ◀────────────────▶ │ Content script│
│  (React)   │                       │  <video>…    │   (page origin)    └──────┬────────┘
└─────┬──────┘                       └──────────────┘                           │ media bytes
      │ runtime messages                                                          ▼
      ▼                             ┌──────────────────────────────────────────────────────┐
┌──────────────┐  OFF_PROCESS       │              Offscreen document                    │
│   Service    │ ─────────────────▶ │   FFmpeg/WASM (lazy-loaded, single-threaded core)  │
│   worker     │ ◀───────────────── │   decode → trim → encode → blob URL                │
│ (coordinator)│  progress/done     └──────────────────────────────────────────────────────┘
└─────────────┘
       │ chrome.downloads
       ▼
   saved file
```

### Why each context exists

- **Content script** — the *only* context that shares the page's origin
  identity, so it is the only one that can fetch same-origin or CORS-clean
  media (`fetch()` obeys the page's CORS rules).
- **Service worker** — event-driven coordinator. MV3 workers have no DOM, no
  `Worker` constructor and a ~30 s idle lifetime: the wrong home for heavy
  processing, the right home for routing, state and downloads.
- **Offscreen document** — `chrome.offscreen` exists precisely for
  background web-API workloads; it keeps the popup responsive and the job
  alive when the popup closes.
- **Popup** — pure UI. Reads/writes job state through the worker.

See `docs/01-feasibility-and-architecture.md` for the full platform analysis
(CORS, MSE, blob URLs, DRM, service-worker lifetimes, etc.).

## Permissions explained

| Permission | Why |
|---|---|
| `activeTab` | Scan/extract on the tab you invoke AudioSnap from — granted by your click, never silently. |
| `scripting` | Inject the detector/fetcher into the page and its frames. |
| `downloads` | Save the extracted audio with a proper file name. |
| `offscreen` | Create the hidden page that runs FFmpeg. |
| `storage` | Persist settings, history (metadata only) and in-flight job state. |

**No host permissions, no remote code, no analytics, no external fonts/CDNs.**

## Installation (development)

```bash
npm install
npm run build        # produces dist/
# or: npm run watch  # rebuild on change
```

Load it in Chrome:

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `dist/` folder.
4. Pin AudioSnap from the puzzle menu.

Requires Chrome ≥ 116 (also works in other Chromium browsers).

## How to use

1. Open any page with a video and click the AudioSnap icon — it scans
   automatically (or press *Scan again*).
2. Pick a video → choose format/quality, optionally enable **Trim** and set
   start/end, edit the file name.
3. **Extract audio** — watch live progress; cancel any time.
4. Preview with the built-in player + waveform, then **Download audio**.

Local test pages for every supported/unsupported scenario live in
`test-pages/` (see `docs/02-testing-checklist.md`).

## Known limitations

- Cross-origin media without CORS cannot be downloaded in v1 (no host
  permissions). A future version may offer *optional* per-origin permission.
- MSE/HLS/DASH/DRM/live media are detected and explained, not extracted.
- Closed shadow roots are invisible to content scripts.
- Files above **512 MB** are rejected with a clear message (the whole file
  must fit in memory for WASM processing).
- Thumbnails require the page's video to be CORS-clean; otherwise a fallback
  icon is shown.
- The recent-conversions list stores metadata only (privacy by design).

## Privacy & security

- All processing is **local**; media never leaves your machine.
- Fetching uses the page's own access rights — AudioSnap gains no extra
  network authority (same cookies the page already uses, nothing more).
- No `eval`, no remote scripts, no inline scripts; MV3 default CSP.
- FFmpeg core ships bundled and is loaded from the extension origin.
- DRM, authentication, and access controls are never circumvented.

## Development commands

```bash
npm run build   # production build → dist/
npm run watch   # rebuild on save
npm run icons   # regenerate extension icons
```

## Future improvements (honest roadmap)

- Optional per-origin host permission (user-consented) for no-CORS CDNs.
- Unencrypted HLS VOD support (playlist parsing + segment joining).
- Codec passthrough mode (`-c:a copy`) with real codec probing.
- Waveform-based trimming of the *source* audio after a light pre-decode.
- Multithreaded FFmpeg core (`crossOriginIsolated`) for faster encodes.

## Demo script (2 minutes)

1. `npx serve test-pages` → open `http://localhost:3000/single-video.html`.
2. Click the AudioSnap icon → the video card appears with size + duration.
3. Extract → pick MP3 192 kbps → enable Trim (00:10–00:20) → Extract.
4. Progress animates; the popup can even be closed and reopened mid-job.
5. Preview plays the 10-second clip; waveform renders; **Download audio**.
6. Open `test-pages/mse-player.html` → show the graceful "streaming player"
   state — the honesty story.

## Describing this project on a resume (accurately)

> **AudioSnap** — Chrome MV3 extension (React, Vite, FFmpeg/WASM) that
> extracts, trims and converts audio from HTML5 web videos entirely
> client-side. Designed a four-context MV3 architecture (popup / service
> worker / content script / offscreen document) around real platform
> constraints — CORS, MSE, DRM, worker lifetimes — with a minimal
> five-permission footprint and graceful, explanatory handling of
> unsupported media.

---

*Built as a portfolio project. See `docs/` for the feasibility analysis and
the testing checklist.*

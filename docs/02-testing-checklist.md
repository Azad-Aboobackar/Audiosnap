# AudioSnap — Testing Checklist

Run `npm run build`, load `dist/` as an unpacked extension (README §Installation),
then work through the scenarios below. `test-pages/` contains ready-made pages;
serve them with `npx serve test-pages` (and follow the notes in
`test-pages/cross-origin-nocors.html` for the no-CORS case).

For each row: **expected behavior** is what a healthy build does.

| # | Scenario | How | Expected |
|---|---|---|---|
| 1 | Page with no video | `test-pages/no-video.html` | Empty state card, "Scan again" works |
| 2 | One HTML5 video | `test-pages/single-video.html` | One card (960×540-ish, 09:56), full extract → preview → download |
| 3 | Multiple videos | `test-pages/multi-video.html` | Three cards listed; each extracts independently |
| 4 | Missing metadata (`preload="none"`) | `test-pages/no-metadata.html` | Card shows "duration unknown"; Start disabled with hint; after playing once + rescan, works |
| 5 | MSE / blob player | `test-pages/mse-player.html` | Card listed, disabled with "Streaming player (MSE/blob)" reason |
| 6 | Cross-origin without CORS | `test-pages/cross-origin-nocors.html` | Card appears; extraction fails with a clear CORS explanation (no silent crash) |
| 7 | Cross-origin with CORS | `test-pages/single-video.html` (googleapis sends `Access-Control-Allow-Origin: *`) | Full pipeline succeeds |
| 8 | Large media (>512 MB) | Any page with a big MP4 | Fetch phase returns a "above the 512 MB limit" error, job state = error |
| 9 | Cancel while downloading | Start an extract, hit Cancel during "Downloading video…" | Job → cancelled; options form returns with notice |
| 10 | Cancel while processing | Start, then Cancel during "Extracting audio…" | FFmpeg worker terminated; job → cancelled |
| 11 | Close popup during processing | Start, close popup, reopen | Job still progressing / completed; UI restores to progress or result view |
| 12 | Download failure | Rename-locked folder, or cancel the Save-As dialog | Toast "Download failed.", extension stays healthy |
| 13 | Reload extension mid-job | `chrome://extensions` → reload while a job runs | Reopen popup → interrupted job shown as error with retry guidance; new scans work |
| 14 | Privileged page | `chrome://settings`, Chrome Web Store | Friendly "Chrome blocks extensions here" error state |
| 15 | Trim | On `single-video.html`, enable Trim: 10 s → 20 s | Output clip is ~10 s (player + waveform reflect it); filename/size sensible |
| 16 | All formats & qualities | MP3/M4A/OGG/WAV at various kbps | Each produces a playable file of the right format (WAV is much larger) |
| 17 | No-audio video | Any silent MP4 you host locally | Error banner: "This video appears to have no audio track." |
| 18 | DRM | Netflix/Prime tab | Card disabled with "Protected media" reason (if the player exposes `<video mediaKeys>`), never any bypass attempt |
| 19 | Theme toggle + settings | Toggle, reload popup | Theme persists; settings defaults apply to next options form |
| 20 | History | Complete 1–2 downloads, reopen popup | Recents list shows metadata-only entries; Clear history works |
| 21 | Other Chromium browsers | Edge / Brave / Opera with `dist/` loaded | Scanning + extraction behave the same (Chromium = same engine) |
| 22 | Memory safety | Extract, then immediately extract again | No OOM crash; FFmpeg FS files deleted between jobs (check DevTools memory on the offscreen page stays flat) |

## Manual verification of honesty claims

- Extract an MP3 and check with any media inspector (e.g. `ffprobe` locally):
  real MPEG audio frames, correct duration — **not** a renamed video file.
- While processing, the popup stays responsive: open it, move around,
  switch themes — no frozen UI (processing lives in the offscreen document).

## What is intentionally NOT tested (unsupported by design)

- DRM bypass, paywall bypass, credential theft — out of scope, never implemented.
- HLS/DASH manifest reconstruction (v1), closed shadow roots, live streams.

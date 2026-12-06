# AudioSnap — Step 1: Feasibility & Architecture Analysis

> Purpose: before writing any code, pin down exactly what Chrome allows, what it
> forbids, and where each piece of AudioSnap must live. This document is the
> source of truth for scope decisions; the README's "Known limitations" section
> will be derived from it.

---

## 1. What content scripts can detect

- A content script runs in an **isolated JavaScript world** but shares the
  page's **DOM**. It can run `document.querySelectorAll('video')` and read any
  DOM property: `duration`, `videoWidth`, `videoHeight`, `readyState`,
  `paused`, `muted`, etc.
- It can also traverse **open shadow roots** recursively. **Closed** shadow
  roots are invisible to everyone except the page itself — if a site hides a
  player there, we cannot see it.
- Content in `<iframe>`s is a separate document. To scan frames, the script
  must be executed with `allFrames: true` (we'll use
  `chrome.scripting.executeScript({ allFrames: true })`), which covers
  cross-origin iframes too.
- Content scripts **cannot** read the page's JS variables (isolated world),
  but we don't need to — everything we need is on the DOM.
- Content scripts cannot run at all on privileged pages (`chrome://`,
  Chrome Web Store, `view-source:`). Chrome rejects script injection there;
  we surface this as a friendly error state.

## 2. How `<video>` works — `src` vs `currentSrc`

- The `src` **attribute** may be empty even when a video plays, because the
  actual URL can come from a `<source>` child element or be assigned via JS.
- `video.src` (property) mirrors the attribute; **`video.currentSrc` is the
  URL actually being loaded** — the winning `<source>` or the `src` value.
  Always prefer `currentSrc` for detection.
- For players built on **Media Source Extensions (MSE)**, `currentSrc` is a
  `blob:` URL that points at a `MediaSource` object — **not a file**.
- `duration` can be `Infinity` (live streams) or `NaN` (metadata not loaded
  yet). Dimensions are `0` until metadata loads. All of this must be handled.

## 3. The four execution contexts in Manifest V3

| Context | Lifetime | DOM? | Role in AudioSnap |
|---|---|---|---|
| **Popup** | Alive only while open | Yes | UI only: list videos, show progress, preview, download button |
| **Service worker** (background) | Event-driven; killed ~30 s after last event | No | Message router, job-state keeper, offscreen-doc lifecycle, `chrome.downloads` |
| **Content script** | Injected per tab/frame | Page DOM | Detect `<video>` elements, fetch fetchable media bytes |
| **Offscreen document** | Created on demand via `chrome.offscreen` | Yes (hidden) | Runs FFmpeg/WASM: demux → trim → encode |

Messaging facts that shape the design:

- `chrome.runtime.sendMessage` — one-shot (popup ↔ SW ↔ content script).
- `chrome.tabs.sendMessage(tabId, ...)` — SW → content script in a specific
  tab/frame.
- `chrome.runtime.connect` — long-lived `Port`, used for progress streams.
- The popup has **no direct channel to content scripts**; everything routes
  through the service worker.
- The popup is destroyed when closed → it must never own long-running work or
  the only copy of job state.

## 4. Hard platform limits (and how we respond)

### Service workers
No DOM, **no `Worker` constructor**, and the worker is terminated after ~30 s
of idleness. Consequence: **heavy processing cannot live in the SW.** Its job
is coordination: route messages, persist job state to `chrome.storage.session`
(so a SW restart doesn't lose an in-flight job), own the offscreen document,
trigger downloads. During a job, steady progress messages keep it warm.

### Blob URLs
- Blob URLs are origin-scoped, in-memory, and revocable.
- A blob created **by the page** is only fetchable from that page's origin —
  which is exactly why the *content script* (which fetches with the page's
  origin identity) is the right place to download media bytes.
- An MSE blob URL (`blob:…` backed by a `MediaSource`) **cannot be fetched** —
  there are no bytes behind it. Detect and mark unsupported.
- All extension pages share one origin (`chrome-extension://<id>`), so a blob
  created in the offscreen document is usable in the popup for `<audio>`
  preview and by `chrome.downloads`.

### CORS & cross-origin media
- Media elements are exempt from CORS **for playback**: a cross-origin MP4
  plays fine. But `fetch()` is not exempt.
- Content-script `fetch()` runs under the **page's CORS policy**: same-origin
  media always works; cross-origin media only if the server sends
  `Access-Control-Allow-Origin`.
- Bypassing CORS would require broad host permissions. **V1 deliberately ships
  with zero host permissions**, so cross-origin/no-CORS media is reported as
  unsupported with a clear message. (A future version could add *optional*
  host permissions requested per-origin, user-consented — noted, not built.)
- Same CORS rule taints `<canvas>`: thumbnails for cross-origin videos throw
  `SecurityError` on `toDataURL()`. We try, catch, and fall back to an icon.

### Media Source Extensions (MSE)
Players (hls.js, dash.js, YouTube, most big streaming sites) feed decrypted
segments into `SourceBuffer`s from JS. The only URL we can see is a
`MediaSource` blob URL; the actual segment URLs are inside page JS we can't
see. There is **no legitimate generic way** to reconstruct the media. We mark
these as "Streaming player (MSE) — not supported".

### HLS / DASH
Chrome has **no native HLS playback**; on Chrome, HLS/DASH always means MSE
(see above). A raw `.m3u8`/`.mpd` URL in `currentSrc` is detectable, but
supporting it means playlist parsing, segment fetching, and possibly AES key
handling — out of scope for v1; noted as future work for *unencrypted VOD*.

### DRM (EME)
With Encrypted Media Extensions, decryption happens inside the
hardware-backed CDM. Bytes and decoded pixels are never reachable by web
content or extensions. We detect (`video.mediaKeys` / `encrypted` events,
`readyState` stuck at 0 with a blob URL) and report **"Protected media — not
supported"**. AudioSnap never attempts to bypass DRM, authentication, or
access controls.

### Why "works on every website" cannot be promised
Any honest answer combines: MSE opacity, DRM, CORS, closed shadow roots,
privileged pages, and sites that swap players dynamically. Our promise
instead: **works on pages with direct-file HTML5 video; detects everything
else and explains exactly why it can't help.**

## 5. Downloads & popup lifecycle

- `chrome.downloads.download({ url, filename, saveAs })` with the
  `downloads` permission. Blob URLs created in extension contexts are
  supported by current Chrome — to be confirmed in the testing phase.
- We revoke object URLs only after the download has actually started
  (`chrome.downloads.onChanged`), never before.
- If the popup is closed mid-processing, the offscreen document keeps
  working; the popup re-reads job state from the SW / `storage.session` when
  it reopens.

## 6. Realistic v1 scope

| Scenario | V1 behavior |
|---|---|
| `<video>` with direct file URL, same-origin | ✅ Full pipeline: extract → preview → trim → encode (MP3/M4A/OGG/WAV) → download |
| Direct file URL, cross-origin **with** CORS | ✅ Same as above |
| Direct file URL, cross-origin **without** CORS | ⛔ Detected, marked "blocked by CORS", explanation shown |
| MSE / blob: players (hls.js, dash.js, YouTube…) | ⛔ Detected, marked "Streaming player — not supported" |
| DRM / EME media | ⛔ Detected, marked "Protected media" |
| Live streams (`duration === Infinity`) | ⛔ Detected, marked unsupported in v1 |
| `<video>` inside iframes / open shadow roots | ✅ Scanned |
| `chrome://`, Web Store pages | ⛔ Friendly "Chrome blocks extensions here" state |

## 7. Architecture decisions (with rationale)

1. **Detection & fetching in the content script.** Only context with page
   origin identity → the only one that can fetch same-origin / CORS-clean
   media and page blob URLs.
2. **Service worker = coordinator only.** No processing (no DOM, no Workers,
   30 s lifetime). Persists job state to `chrome.storage.session`.
3. **Offscreen document = the processing engine.** `chrome.offscreen` exists
   precisely for web-API workloads that don't fit a SW. It keeps the popup
   responsive and survives the popup closing. Created on first "Extract"
   click, closed after the job settles (with a small grace period).
4. **FFmpeg/WASM (`@ffmpeg/ffmpeg` 0.12 + single-threaded `@ffmpeg/core`),
   lazy-loaded.** Chosen because it performs a *real* conversion — demux the
   container, decode audio, trim (`-ss`/`-to`), re-encode — and supports the
   output formats users expect. Rejected alternatives:
   - `decodeAudioData` + JS encoders — unreliable demuxing of *video*
     containers across Chrome versions.
   - `captureStream()` + `MediaRecorder` — records in real time (a 10-minute
     video takes 10 minutes) and can't trim cleanly.
   - WebCodecs — powerful but requires writing a container demuxer by hand.
   Single-threaded core avoids COOP/COEP header requirements; it is slower
   than multithreaded but far simpler and fully sufficient for typical clips.
5. **Permissions are minimal:** `activeTab`, `scripting`, `downloads`,
   `offscreen`, `storage`. No host permissions, no analytics, no remote code.
   Scanning is triggered by the user opening the popup (a genuine user
   gesture, which activates `activeTab`).
6. **Memory policy:** media is fetched to a `Blob`, handed to FFmpeg's in-
   memory filesystem as an `ArrayBuffer`. Soft guidance ≤ ~300–500 MB
   depending on machine; oversized jobs fail fast with a clear error instead
   of crashing the tab.

## 8. Risks to verify during the testing phase

- `chrome.downloads` + `blob:chrome-extension://…` URLs (expected to work on
  current Chrome; test early in Phase 1).
- SW keep-alive under long jobs with progress traffic every few hundred ms.
- Memory ceiling behavior on large inputs.

---

**Decision:** proceed to Step 2 — final project structure — with the scope and
context split defined above. No DRM/CORS/security bypasses at any point.

/**
 * AudioSnap offscreen document.
 *
 * This hidden extension page is the processing engine. It exists because:
 *   - the popup dies when closed and must stay responsive anyway,
 *   - the MV3 service worker has no DOM/Worker support and a ~30 s idle
 *     lifetime,
 *   - chrome.offscreen documents are designed exactly for this kind of
 *     background web-API workload.
 *
 * FFmpeg/WASM (@ffmpeg/ffmpeg 0.12 + single-threaded @ffmpeg/core) is
 * lazy-loaded from files bundled in dist/ffmpeg/ — the ~10 MB core is
 * only fetched and instantiated when the user starts their first
 * extraction in a session. Everything runs locally; nothing is uploaded.
 */

import { FFmpeg } from '@ffmpeg/ffmpeg';
import { buildFfmpegArgs, getFormat } from '../media/formats.js';
import { extensionFromUrl } from '../utils/format.js';

const MSG = {
  OFF_PROCESS: 'AUDIOSNAP_OFF_PROCESS',
  OFF_CANCEL: 'AUDIOSNAP_OFF_CANCEL',
  OFF_REVOKE: 'AUDIOSNAP_OFF_REVOKE',
  OFF_PROGRESS: 'AUDIOSNAP_OFF_PROGRESS',
  OFF_DONE: 'AUDIOSNAP_OFF_DONE',
  OFF_FAILED: 'AUDIOSNAP_OFF_FAILED',
};

const INPUT_EXTENSIONS = new Set([
  'mp4', 'm4v', 'mov', 'webm', 'ogv', 'ogg', 'mkv', 'avi', 'ts', 'mp3', 'm4a', 'wav', 'flac', 'aac',
]);

let ffmpeg = null;
let loading = null;
let currentJobId = null;
let cancelled = false;
let lastLogs = [];
let lastProgressSent = 0;

/* ------------------------------------------------------------------ */
/* FFmpeg lifecycle                                                    */
/* ------------------------------------------------------------------ */

async function getFfmpeg() {
  if (ffmpeg) return ffmpeg;
  if (loading) return loading;

  loading = (async () => {
    console.log('[AudioSnap] initializing FFmpeg instance...');
    const instance = new FFmpeg();

    instance.on('log', ({ message }) => {
      // DEBUG: mirror every ffmpeg line to the console so real errors are
      // visible instead of being swallowed by the generic failure message.
      console.log('[ffmpeg]', message);
      lastLogs.push(message);
      if (lastLogs.length > 8) lastLogs.shift();
    });

    instance.on('progress', ({ progress }) => {
      // Throttle to ~4 messages/second so messaging overhead stays tiny.
      const now = Date.now();
      if (now - lastProgressSent < 250 || !currentJobId) return;
      lastProgressSent = now;
      chrome.runtime
        .sendMessage({ type: MSG.OFF_PROGRESS, jobId: currentJobId, ratio: progress })
        .catch(() => {});
    });

    // The ESM core lives in dist/ffmpeg/ (copied by the Vite build).
    // FFmpeg's internal worker is a module worker, so it loads the core
    // with a dynamic import — we pass the same-origin chrome-extension://
    // URL directly. That satisfies the MV3 default CSP (`script-src 'self'`)
    // and avoids both remote CDNs and blob-URL script loading.
    //
    // IMPORTANT: @ffmpeg/ffmpeg's default behavior is to spin up its
    // internal Worker via a blob: URL. MV3's default extension CSP does
    // NOT allow blob: worker scripts, so that worker creation can fail
    // silently and getFfmpeg() throws before any media is even touched.
    // Passing classWorkerURL forces it to load the worker script as a
    // same-origin chrome-extension:// file instead, which MV3 permits.
    const base = chrome.runtime.getURL('ffmpeg');
    console.log('[AudioSnap] crossOriginIsolated:', self.crossOriginIsolated);
    console.log('[AudioSnap] loading ffmpeg core from:', base);

    try {
      await instance.load({
        coreURL: `${base}/ffmpeg-core.js`,
        wasmURL: `${base}/ffmpeg-core.wasm`,
        classWorkerURL: `${base}/worker.js`,
      });
    } catch (loadError) {
      console.error('[AudioSnap] FFmpeg failed to load:', loadError);
      throw loadError;
    }

    console.log('[AudioSnap] FFmpeg loaded successfully.');
    ffmpeg = instance;
    return instance;
  })();

  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** After terminate() the instance is unusable — force a fresh load. */
function resetFfmpeg() {
  ffmpeg = null;
  loading = null;
}

/* ------------------------------------------------------------------ */
/* Job handling                                                        */
/* ------------------------------------------------------------------ */

function sendToWorker(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

function failureMessage(error) {
  const logs = lastLogs.join('\n');
  if (/matches no streams|does not contain any stream|Output file is empty/i.test(logs)) {
    return 'This video appears to have no audio track.';
  }
  if (/Invalid data found/i.test(logs)) {
    return 'The media could not be decoded — the file may be incomplete or use an unsupported codec.';
  }
  if (/memory|allocation/i.test(String((error && error.message) || ''))) {
    return 'Ran out of memory processing this file. Try a shorter clip or smaller video.';
  }
  return 'FFmpeg could not process this media. The codec may be unsupported by the WASM build.';
}

async function processJob(message) {
  const { jobId, buffer, mediaSrc, options } = message;
  currentJobId = jobId;
  cancelled = false;
  lastLogs = [];

  const format = getFormat(options.formatId);
  const inputExt = INPUT_EXTENSIONS.has(extensionFromUrl(mediaSrc)) ? extensionFromUrl(mediaSrc) : 'mp4';
  const inputName = `input.${inputExt}`;
  const outputName = `output.${format.ext}`;

  let ff;
  try {
    ff = await getFfmpeg();

    await ff.writeFile(inputName, new Uint8Array(buffer));
    // The ArrayBuffer has been copied into FFmpeg's filesystem; release
    // our reference so the GC can reclaim it.
    message.buffer = null;

    const args = buildFfmpegArgs({
      inputName,
      outputName,
      format,
      bitrateKbps: options.bitrateKbps,
      startSec: options.startSec,
      endSec: options.endSec,
    });

    console.log('[AudioSnap] ffmpeg args:', args);
    console.log('[AudioSnap] inputName:', inputName, 'outputName:', outputName, 'inputExt:', inputExt, 'mediaSrc:', mediaSrc);

    const exitCode = await ff.exec(args);
    console.log('[AudioSnap] ffmpeg exit code:', exitCode);
    if (exitCode !== 0) throw new Error(`ffmpeg exited with code ${exitCode}`);

    const data = await ff.readFile(outputName);
    const blob = new Blob([data], { type: format.mime });
    const url = URL.createObjectURL(blob);

    await ff.deleteFile(inputName).catch(() => {});
    await ff.deleteFile(outputName).catch(() => {});

    sendToWorker({
      type: MSG.OFF_DONE,
      jobId,
      url,
      size: blob.size,
      ext: format.ext,
      mime: format.mime,
      clipSeconds: Math.max(0.1, options.endSec - options.startSec),
    });
  } catch (error) {
    if (cancelled) {
      // The worker already moved the job to CANCELLED; nothing to report.
      return;
    }
    // DEBUG: full error + recent ffmpeg log lines, so the real cause is
    // visible in the offscreen document's console (Inspect views: offscreen.html).
    console.error('[AudioSnap] processJob failed:', error);
    console.error('[AudioSnap] recent ffmpeg logs:', lastLogs);
    sendToWorker({ type: MSG.OFF_FAILED, jobId, message: failureMessage(error) });
  } finally {
    currentJobId = null;
  }
}

async function cancelJob() {
  cancelled = true;
  if (ffmpeg) {
    try {
      ffmpeg.terminate();
    } catch { /* already dead */ }
    resetFfmpeg();
  }
}

console.log('[AudioSnap offscreen] booting');

/* ------------------------------------------------------------------ */
/* Message routing                                                     */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return undefined;

  console.log('[AudioSnap offscreen] received message:', message.type, message.jobId || '');

  switch (message.type) {
    case MSG.OFF_PROCESS:
      console.log('[AudioSnap offscreen] starting processJob');
      processJob(message); // fire-and-forget; results go via sendMessage
      sendResponse({ ok: true });
      return undefined;

    case MSG.OFF_CANCEL:
      cancelJob().then(() => sendResponse({ ok: true }));
      return true;

    case MSG.OFF_REVOKE:
      // The blob was created in this document, so revoke it here.
      try {
        URL.revokeObjectURL(message.url);
      } catch { /* already revoked */ }
      sendResponse({ ok: true });
      return undefined;

    default:
      return undefined;
  }
});
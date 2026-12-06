/**
 * AudioSnap service worker (MV3 background).
 *
 * Architectural decision: the service worker is a COORDINATOR, never a
 * processor. Service workers have no DOM, no Worker constructor, and are
 * killed ~30 s after their last event — so FFmpeg runs in an offscreen
 * document instead. The worker's jobs are:
 *
 *   - inject/poll the content script (scanning + media download)
 *   - own the job state machine (fetching → processing → done/error)
 *   - persist job state to chrome.storage.session (survives SW restarts)
 *   - create/close the offscreen document
 *   - trigger chrome.downloads and keep the "recent conversions" list
 *
 * Built as a self-contained classic script on purpose: it imports nothing,
 * so the manifest can load it without "type": "module". The message-type
 * constants below mirror src/utils/messages.js — keep them in sync.
 */

/* ------------------------------------------------------------------ */
/* Constants (mirror of src/utils/messages.js)                         */
/* ------------------------------------------------------------------ */

const MSG = {
  SCAN_TAB: 'AUDIOSNAP_SCAN_TAB',
  START_JOB: 'AUDIOSNAP_START_JOB',
  CANCEL_JOB: 'AUDIOSNAP_CANCEL_JOB',
  GET_STATE: 'AUDIOSNAP_GET_STATE',
  DOWNLOAD: 'AUDIOSNAP_DOWNLOAD',
  DISCARD: 'AUDIOSNAP_DISCARD',
  CS_SCAN: 'AUDIOSNAP_CS_SCAN',
  CS_FETCH: 'AUDIOSNAP_CS_FETCH',
  CS_ABORT: 'AUDIOSNAP_CS_ABORT',
  OFF_PROCESS: 'AUDIOSNAP_OFF_PROCESS',
  OFF_CANCEL: 'AUDIOSNAP_OFF_CANCEL',
  OFF_REVOKE: 'AUDIOSNAP_OFF_REVOKE',
  OFF_PROGRESS: 'AUDIOSNAP_OFF_PROGRESS',
  OFF_DONE: 'AUDIOSNAP_OFF_DONE',
  OFF_FAILED: 'AUDIOSNAP_OFF_FAILED',
  STATE_CHANGED: 'AUDIOSNAP_STATE_CHANGED',
  RECENTS_CHANGED: 'AUDIOSNAP_RECENTS_CHANGED',
};

const STATUS = {
  FETCHING: 'fetching',
  PROCESSING: 'processing',
  DONE: 'done',
  ERROR: 'error',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
};

const CONTENT_SCRIPT = 'content.js';
const OFFSCREEN_PATH = 'offscreen.html';
const MAX_INPUT_BYTES = 512 * 1024 * 1024; // mirror of utils/messages.js
const RECENTS_KEY = 'audiosnap.recents';
const RECENTS_LIMIT = 20;
const SESSION_KEY = 'audiosnap.job';

/** The single in-memory job (AudioSnap processes one file at a time). */
let job = null;
/** chrome.downloads ids we started, mapped to their job id. */
const trackedDownloads = new Map();

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function broadcast(type, payload) {
  // With no popup open there is no receiver — that is fine.
  chrome.runtime.sendMessage({ type, ...payload }).catch(() => {});
}

async function persistJob() {
  try {
    // Only serializable, small fields — never media buffers.
    await chrome.storage.session.set({ [SESSION_KEY]: job });
  } catch {
    /* session storage unavailable: state simply won't survive restarts */
  }
}

function updateJob(patch) {
  if (!job) return;
  Object.assign(job, patch);
  persistJob();
  broadcast(MSG.STATE_CHANGED, { job });
}

function isBusy() {
  return job && (job.status === STATUS.FETCHING || job.status === STATUS.PROCESSING);
}

function friendlyInjectionError(error) {
  const text = String((error && error.message) || '');
  if (/cannot access|not allowed|blocked|restricted/i.test(text)) {
    return 'Chrome blocks extensions on this page (chrome://, extension pages, the Chrome Web Store, etc.).';
  }
  return `Could not scan this page: ${text || 'unknown error'}`;
}

/* ------------------------------------------------------------------ */
/* Offscreen document management                                       */
/* ------------------------------------------------------------------ */

async function ensureOffscreen() {
  console.log('[AudioSnap SW] ensureOffscreen start');
  if (chrome.offscreen.hasDocument) {
    try {
      const hasDoc = await chrome.offscreen.hasDocument();
      console.log('[AudioSnap SW] offscreen hasDocument:', hasDoc);
      if (hasDoc) return;
    } catch (error) {
      console.error('[AudioSnap SW] offscreen.hasDocument failed:', error);
      /* fall through and try to create */
    }
  }
  try {
    const url = chrome.runtime.getURL(OFFSCREEN_PATH);
    console.log('[AudioSnap SW] creating offscreen doc at:', url);
    await chrome.offscreen.createDocument({
      url,
      reasons: ['WORKERS'],
      justification: 'Run FFmpeg/WASM audio extraction without blocking the popup',
    });
    console.log('[AudioSnap SW] offscreen document created');
  } catch (error) {
    console.error('[AudioSnap SW] offscreen.createDocument failed:', error);
    throw error;
  }
}

async function closeOffscreen() {
  try {
    await chrome.offscreen.closeDocument();
  } catch { /* already closed */ }
}

/* ------------------------------------------------------------------ */
/* Scanning                                                            */
/* ------------------------------------------------------------------ */

async function scanTab(tabId) {
  // Inject into all frames first; if any frame rejects the whole call,
  // fall back to the top frame only.
  let injections;
  try {
    injections = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: [CONTENT_SCRIPT],
    });
  } catch (allFramesError) {
    try {
      injections = await chrome.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: [CONTENT_SCRIPT],
      });
    } catch (topFrameError) {
      throw new Error(friendlyInjectionError(allFramesError || topFrameError));
    }
  }

  // Ask each injected frame for its videos. Frames that navigated away
  // in the meantime are skipped, not fatal.
  const items = [];
  for (const injection of injections) {
    try {
      const result = await chrome.tabs.sendMessage(
        tabId,
        { type: MSG.CS_SCAN },
        { frameId: injection.frameId },
      );
      if (!result || !Array.isArray(result.videos)) continue;
      for (const [index, video] of result.videos.entries()) {
        items.push({
          ...video,
          index,
          frameId: injection.frameId,
          tabId,
          pageUrl: result.pageUrl,
          pageTitle: result.pageTitle,
          isTopFrame: injection.frameId === 0,
        });
      }
    } catch { /* frame unavailable — skip it */ }
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* Job pipeline                                                        */
/* ------------------------------------------------------------------ */

async function startJob({ media, options }) {
  if (isBusy()) throw new Error('Another extraction is already running.');

  job = {
    id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    status: STATUS.FETCHING,
    progress: 0,
    fetchedBytes: 0,
    error: null,
    result: null,
    media,
    options,
    createdAt: Date.now(),
  };
  await persistJob();
  broadcast(MSG.STATE_CHANGED, { job });

  try {
    await fetchPhase();
    if (job.status === STATUS.CANCELLED) return;
    await processPhase();
  } catch (error) {
    if (job.status !== STATUS.CANCELLED) {
      updateJob({
        status: STATUS.ERROR,
        error: { message: (error && error.message) || 'Something went wrong while processing this video.' },
      });
    }
  }
}

async function fetchPhase() {
  const { tabId, frameId, src } = job.media;

  // Re-inject in case the page navigated since the scan.
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      files: [CONTENT_SCRIPT],
    });
  } catch (error) {
    throw new Error('The page changed since the scan. Go back and scan again.');
  }

  let response;
  try {
    response = await chrome.tabs.sendMessage(
      tabId,
      { type: MSG.CS_FETCH, jobId: job.id, url: src, maxBytes: MAX_INPUT_BYTES },
      { frameId },
    );
  } catch {
    throw new Error('The page changed since the scan. Go back and scan again.');
  }

  if (job.status === STATUS.CANCELLED) return;
  if (!response || !response.ok) {
    if (response && response.code === 'cancelled') return;
    throw new Error((response && response.message) || 'Could not download the media.');
  }

  updateJob({ status: STATUS.PROCESSING, progress: 0, fetchedBytes: response.size });

  await ensureOffscreen();
  // Fire-and-forget: results arrive as OFF_PROGRESS / OFF_DONE / OFF_FAILED
  // messages. Holding a multi-minute sendResponse promise here would be
  // fragile across service worker lifetimes.
  console.log('[AudioSnap SW] sending OFF_PROCESS to offscreen', { jobId: job.id, src });
  chrome.runtime
    .sendMessage({
      type: MSG.OFF_PROCESS,
      jobId: job.id,
      buffer: response.buffer,
      mediaSrc: src,
      options: job.options,
    })
    .catch((error) => {
      console.error('[AudioSnap SW] OFF_PROCESS send failed:', error);
      updateJob({
        status: STATUS.ERROR,
        error: { message: 'The processing engine could not be started. Try again.' },
      });
    });
}

async function processPhase() {
  // Processing is event-driven (see onMessage handler). Nothing to await
  // here; the job state machine advances via OFF_* messages.
}

async function cancelJob() {
  if (!job) return;
  if (job.status === STATUS.FETCHING) {
    try {
      await chrome.tabs.sendMessage(
        job.media.tabId,
        { type: MSG.CS_ABORT, jobId: job.id },
        { frameId: job.media.frameId },
      );
    } catch { /* page already gone — job will settle via timeout below */ }
  } else if (job.status === STATUS.PROCESSING) {
    chrome.runtime.sendMessage({ type: MSG.OFF_CANCEL, jobId: job.id }).catch(() => {});
  }
  updateJob({ status: STATUS.CANCELLED, progress: 0 });
}

async function discardResult() {
  if (job && job.result && job.result.url) {
    chrome.runtime
      .sendMessage({ type: MSG.OFF_REVOKE, url: job.result.url })
      .catch(() => {});
  }
  job = null;
  await chrome.storage.session.remove(SESSION_KEY).catch(() => {});
  await closeOffscreen();
  broadcast(MSG.STATE_CHANGED, { job: null });
}

/* ------------------------------------------------------------------ */
/* Downloads & recents                                                 */
/* ------------------------------------------------------------------ */

async function downloadResult({ filename, saveAs }) {
  if (!job || job.status !== STATUS.DONE || !job.result) {
    throw new Error('Nothing ready to download.');
  }
  const { url, ext } = job.result;
  const downloadId = await chrome.downloads.download({
    url,
    filename: `${filename}.${ext}`,
    saveAs: Boolean(saveAs),
    conflictAction: 'uniquify',
  });
  trackedDownloads.set(downloadId, job.id);
  return { downloadId };
}

async function appendRecent(entry) {
  const stored = await chrome.storage.local.get(RECENTS_KEY);
  const recents = Array.isArray(stored[RECENTS_KEY]) ? stored[RECENTS_KEY] : [];
  recents.unshift(entry);
  await chrome.storage.local.set({ [RECENTS_KEY]: recents.slice(0, RECENTS_LIMIT) });
  broadcast(MSG.RECENTS_CHANGED, {});
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state || !trackedDownloads.has(delta.id)) return;

  if (delta.state.current === 'complete') {
    const jobId = trackedDownloads.get(delta.id);
    trackedDownloads.delete(delta.id);
    if (job && job.id === jobId && job.result) {
      appendRecent({
        id: `${jobId}-${Date.now()}`,
        name: job.options.filename,
        ext: job.result.ext,
        size: job.result.size,
        clipSeconds: job.result.clipSeconds,
        sourceTitle: job.media.pageTitle || job.media.label || 'Video',
        at: Date.now(),
      });
      updateJob({ downloaded: true });
    }
  } else if (delta.state.current === 'interrupted') {
    trackedDownloads.delete(delta.id);
  }
});

/* ------------------------------------------------------------------ */
/* State restore (service worker may restart at any time)              */
/* ------------------------------------------------------------------ */

async function hydrateJob() {
  if (job) return job;
  const stored = await chrome.storage.session.get(SESSION_KEY).catch(() => ({}));
  const persisted = stored[SESSION_KEY];
  if (!persisted) return null;

  // A job that was mid-flight when the worker died cannot be resumed.
  if (persisted.status === STATUS.FETCHING || persisted.status === STATUS.PROCESSING) {
    persisted.status = STATUS.INTERRUPTED;
    persisted.error = { message: 'Processing was interrupted (the browser restarted the extension worker). Please try again.' };
    chrome.storage.session.set({ [SESSION_KEY]: persisted }).catch(() => {});
  }
  job = persisted;
  return job;
}

/* ------------------------------------------------------------------ */
/* Message routing                                                     */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return undefined;

  switch (message.type) {
    case MSG.GET_STATE: {
      hydrateJob().then((current) => sendResponse({ job: current }));
      return true;
    }

    case MSG.SCAN_TAB: {
      scanTab(message.tabId)
        .then((items) => sendResponse({ ok: true, items }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    case MSG.START_JOB: {
      startJob(message)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    case MSG.CANCEL_JOB: {
      cancelJob().then(() => sendResponse({ ok: true }));
      return true;
    }

    case MSG.DOWNLOAD: {
      downloadResult(message)
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    case MSG.DISCARD: {
      discardResult().then(() => sendResponse({ ok: true }));
      return true;
    }

    /* ---- from the offscreen document ------------------------------ */

    case MSG.OFF_PROGRESS: {
      if (job && message.jobId === job.id && job.status === STATUS.PROCESSING) {
        updateJob({ progress: Math.min(1, Math.max(0, Number(message.ratio) || 0)) });
      }
      return undefined;
    }

    case MSG.OFF_DONE: {
      if (job && message.jobId === job.id) {
        updateJob({
          status: STATUS.DONE,
          progress: 1,
          result: {
            url: message.url,
            size: message.size,
            ext: message.ext,
            mime: message.mime,
            clipSeconds: message.clipSeconds,
          },
        });
      }
      return undefined;
    }

    case MSG.OFF_FAILED: {
      // Cancelled jobs already moved to CANCELLED — don't overwrite.
      if (job && message.jobId === job.id && job.status === STATUS.PROCESSING) {
        updateJob({
          status: STATUS.ERROR,
          error: { message: message.message || 'Processing failed.' },
        });
      }
      return undefined;
    }

    default:
      return undefined;
  }
});

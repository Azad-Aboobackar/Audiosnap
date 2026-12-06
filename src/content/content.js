/**
 * AudioSnap content script.
 *
 * Injected on demand by the service worker via chrome.scripting.executeScript
 * (we deliberately avoid an always-on "<all_urls>" content script — scanning
 * only happens after the user opens the popup, which activates `activeTab`).
 *
 * This file is built as a self-contained classic script: it must not import
 * anything, and everything it returns crosses a message boundary, so all
 * payloads must be structured-cloneable.
 *
 * Responsibilities:
 *  1. CS_SCAN  — find every <video> in this document, classify it, and try
 *                to capture a small thumbnail.
 *  2. CS_FETCH — download the media bytes. This MUST happen here because a
 *                content script fetches with the page's origin identity:
 *                same-origin URLs and CORS-enabled CDNs work, while the
 *                extension's own contexts would be blocked by CORS.
 *  3. CS_ABORT — abort an in-flight fetch when the user cancels.
 */

/* Message types — mirror of src/utils/messages.js (see note there). */
const CS_SCAN = 'AUDIOSNAP_CS_SCAN';
const CS_FETCH = 'AUDIOSNAP_CS_FETCH';
const CS_ABORT = 'AUDIOSNAP_CS_ABORT';

/** AbortControllers for in-flight fetches, keyed by job id. */
const inflight = new Map();

/* ------------------------------------------------------------------ */
/* Detection                                                           */
/* ------------------------------------------------------------------ */

const UNSUPPORTED_REASONS = {
  'no-source': 'No media URL found — the player loads media through JavaScript (MSE).',
  drm: 'Protected media (DRM). AudioSnap never bypasses content protection.',
  mse: 'Streaming player (MSE/blob) — the media bytes are not exposed to the page.',
  'stream-manifest': 'HLS/DASH manifest — segmented streams are not supported in v1.',
  live: 'Live stream — open-ended media is not supported in v1.',
  scheme: 'Unsupported URL scheme.',
};

/**
 * Classify one <video> element. Returns a plain object that can cross a
 * message boundary. `support.ok === false` means we can show the video in
 * the list but must not offer extraction, with a human-readable reason.
 */
function describeVideo(element) {
  const src = element.currentSrc || element.src || '';

  const info = {
    src,
    duration: Number.isFinite(element.duration) ? element.duration : null,
    width: element.videoWidth || 0,
    height: element.videoHeight || 0,
    paused: element.paused,
    thumbnail: null,
    support: { ok: true, reason: '' },
  };

  if (!src) {
    info.support = { ok: false, reason: UNSUPPORTED_REASONS['no-source'] };
    return info;
  }
  if (element.mediaKeys) {
    info.support = { ok: false, reason: UNSUPPORTED_REASONS.drm };
    return info;
  }
  if (src.startsWith('blob:')) {
    info.support = { ok: false, reason: UNSUPPORTED_REASONS.mse };
    return info;
  }
  if (/\.(m3u8|mpd)(\?|#|$)/i.test(src)) {
    info.support = { ok: false, reason: UNSUPPORTED_REASONS['stream-manifest'] };
    return info;
  }
  if (element.duration === Infinity) {
    info.support = { ok: false, reason: UNSUPPORTED_REASONS.live };
    return info;
  }
  if (!/^(https?:|data:)/i.test(src)) {
    info.support = { ok: false, reason: UNSUPPORTED_REASONS.scheme };
    return info;
  }

  info.thumbnail = captureThumbnail(element);
  return info;
}

/**
 * Draw the current frame onto a small canvas. Cross-origin videos without
 * CORS taint the canvas and throw on toDataURL() — that is expected and we
 * simply fall back to no thumbnail.
 */
function captureThumbnail(element) {
  try {
    if (element.readyState < 2 || !element.videoWidth) return null;
    const width = 192;
    const height = Math.max(1, Math.round((width * element.videoHeight) / element.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(element, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    return dataUrl.length > 120_000 ? null : dataUrl;
  } catch {
    return null;
  }
}

/**
 * Walk the document and any *open* shadow roots looking for <video>
 * elements. Closed shadow roots are unreachable by design — documented
 * as a known limitation.
 */
function scanDocument() {
  const videos = [];

  const walk = (root) => {
    for (const element of root.querySelectorAll('video')) {
      videos.push(describeVideo(element));
    }
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) walk(element.shadowRoot);
    }
  };

  walk(document);
  return {
    pageUrl: location.href,
    pageTitle: document.title || location.hostname,
    videos,
  };
}

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

async function fetchMedia({ jobId, url, maxBytes }, sendResponse) {
  const controller = new AbortController();
  inflight.set(jobId, controller);
  try {
    // `credentials: include` lets us fetch media the page itself can play
    // (the user is already authorized for it). We never try to reach
    // anything the page could not access on its own.
    const response = await fetch(url, { signal: controller.signal, credentials: 'include' });
    if (!response.ok) {
      sendResponse({ ok: false, code: 'http', message: `The media server responded with HTTP ${response.status}.` });
      return;
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      sendResponse({
        ok: false,
        code: 'too-large',
        message: `This media is ${(buffer.byteLength / 1048576).toFixed(0)} MB — above AudioSnap's ${Math.round(maxBytes / 1048576)} MB limit.`,
      });
      return;
    }
    sendResponse({
      ok: true,
      buffer,
      size: buffer.byteLength,
      contentType: response.headers.get('content-type') || '',
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      sendResponse({ ok: false, code: 'cancelled', message: 'Cancelled.' });
    } else {
      // Typically a CORS rejection for cross-origin media.
      sendResponse({
        ok: false,
        code: 'fetch-failed',
        message: 'Could not download the media. It is cross-origin and the server does not allow it (CORS), or the URL is no longer valid.',
      });
    }
  } finally {
    inflight.delete(jobId);
  }
}

/* ------------------------------------------------------------------ */
/* Message routing                                                     */
/* ------------------------------------------------------------------ */

/** Guard against double-registration when the script is re-injected
 *  (e.g. once for scanning and again before fetching). */
if (!globalThis.__audiosnapLoaded) {
  globalThis.__audiosnapLoaded = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return undefined;

    if (message.type === CS_SCAN) {
      sendResponse(scanDocument());
      return undefined;
    }
    if (message.type === CS_FETCH) {
      fetchMedia(message, sendResponse);
      return true; // keep the channel open for the async response
    }
    if (message.type === CS_ABORT) {
      inflight.get(message.jobId)?.abort();
      sendResponse({ ok: true });
      return undefined;
    }
    return undefined;
  });
}

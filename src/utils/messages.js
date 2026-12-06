/**
 * Message types exchanged between AudioSnap's four contexts
 * (popup, service worker, content script, offscreen document).
 *
 * NOTE: the service worker is built as a self-contained classic script
 * and cannot import this module, so it keeps its own copy of these
 * constants. If you add a type here, add it there too.
 */

// Popup → service worker
export const MSG = {
  SCAN_TAB: 'AUDIOSNAP_SCAN_TAB',
  START_JOB: 'AUDIOSNAP_START_JOB',
  CANCEL_JOB: 'AUDIOSNAP_CANCEL_JOB',
  GET_STATE: 'AUDIOSNAP_GET_STATE',
  DOWNLOAD: 'AUDIOSNAP_DOWNLOAD',
  DISCARD: 'AUDIOSNAP_DISCARD',

  // Service worker → content script (via chrome.tabs.sendMessage)
  CS_SCAN: 'AUDIOSNAP_CS_SCAN',
  CS_FETCH: 'AUDIOSNAP_CS_FETCH',
  CS_ABORT: 'AUDIOSNAP_CS_ABORT',

  // Service worker → offscreen document
  OFF_PROCESS: 'AUDIOSNAP_OFF_PROCESS',
  OFF_CANCEL: 'AUDIOSNAP_OFF_CANCEL',
  OFF_REVOKE: 'AUDIOSNAP_OFF_REVOKE',

  // Offscreen document → service worker
  OFF_PROGRESS: 'AUDIOSNAP_OFF_PROGRESS',
  OFF_DONE: 'AUDIOSNAP_OFF_DONE',
  OFF_FAILED: 'AUDIOSNAP_OFF_FAILED',

  // Service worker → popup (broadcast)
  STATE_CHANGED: 'AUDIOSNAP_STATE_CHANGED',
  RECENTS_CHANGED: 'AUDIOSNAP_RECENTS_CHANGED',
};

export const JOB_STATUS = {
  FETCHING: 'fetching',
  PROCESSING: 'processing',
  DONE: 'done',
  ERROR: 'error',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
};

/** Soft ceiling for input media. Larger files risk exhausting memory,
 *  because the whole file must be held in RAM for FFmpeg. */
export const MAX_INPUT_BYTES = 512 * 1024 * 1024;

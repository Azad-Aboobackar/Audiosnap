/**
 * Theme handling: 'system' follows prefers-color-scheme, 'light'/'dark'
 * force it. The choice is persisted in chrome.storage.local.
 */

const THEME_KEY = 'audiosnap.theme';

export async function loadTheme() {
  const stored = await chrome.storage.local.get(THEME_KEY);
  return stored[THEME_KEY] || 'system';
}

export async function saveTheme(mode) {
  await chrome.storage.local.set({ [THEME_KEY]: mode });
}

export function applyTheme(mode) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = resolved;
  return resolved;
}

export function watchSystemTheme(onChange) {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = () => onChange();
  query.addEventListener('change', handler);
  return () => query.removeEventListener('change', handler);
}

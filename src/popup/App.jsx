import { useCallback, useEffect, useRef, useState } from 'react';
import Header from './components/Header.jsx';
import MediaList from './components/MediaList.jsx';
import ExtractOptions from './components/ExtractOptions.jsx';
import ProgressView from './components/ProgressView.jsx';
import ResultView from './components/ResultView.jsx';
import SettingsView from './components/SettingsView.jsx';
import RecentsList from './components/RecentsList.jsx';
import Toasts from './components/Toasts.jsx';
import { MSG, JOB_STATUS } from '../utils/messages.js';
import { applyTheme, loadTheme, saveTheme, watchSystemTheme } from './theme.js';

const SETTINGS_KEY = 'audiosnap.settings';
const RECENTS_KEY = 'audiosnap.recents';

const DEFAULT_SETTINGS = {
  theme: 'system',
  format: 'mp3',
  bitrate: 192,
  template: '{title}',
  saveAs: false,
};

/** Tiny promise wrapper around chrome.runtime.sendMessage. */
function sendToWorker(message) {
  return chrome.runtime.sendMessage(message).catch(() => null);
}

export default function App() {
  const [route, setRoute] = useState('home'); // home | extract | settings
  const [scan, setScan] = useState({ status: 'idle', items: [], error: '' });
  const [job, setJob] = useState(null);
  const [selected, setSelected] = useState(null);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [recents, setRecents] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [resolvedTheme, setResolvedTheme] = useState('dark');
  const toastId = useRef(0);
  const routeRef = useRef('home');

  useEffect(() => {
    routeRef.current = route;
  }, [route]);

  /* ---------- toasts ------------------------------------------------ */

  const toast = useCallback((text, kind = 'info') => {
    const id = ++toastId.current;
    setToasts((current) => [...current.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), 4000);
  }, []);

  /* ---------- boot: theme, settings, persisted job state ------------ */

  useEffect(() => {
    (async () => {
      const storedTheme = await loadTheme();
      setResolvedTheme(applyTheme(storedTheme));

      const stored = await chrome.storage.local.get([SETTINGS_KEY, RECENTS_KEY]);
      if (stored[SETTINGS_KEY]) setSettings({ ...DEFAULT_SETTINGS, ...stored[SETTINGS_KEY] });
      if (Array.isArray(stored[RECENTS_KEY])) setRecents(stored[RECENTS_KEY]);

      const state = await sendToWorker({ type: MSG.GET_STATE });
      if (state && state.job) {
        setJob(state.job);
        restoreRouteForJob(state.job);
      } else {
        scanPage();
      }
    })();

    const offThemeWatch = watchSystemTheme(async () => {
      setResolvedTheme(applyTheme(await loadTheme()));
    });

    // Live job updates from the service worker.
    const onMessage = (message) => {
      if (message.type === MSG.STATE_CHANGED) {
        setJob(message.job);
        restoreRouteForJob(message.job);
      }
      if (message.type === MSG.RECENTS_CHANGED) {
        chrome.storage.local.get(RECENTS_KEY).then((stored) => {
          setRecents(Array.isArray(stored[RECENTS_KEY]) ? stored[RECENTS_KEY] : []);
        });
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      offThemeWatch();
      chrome.runtime.onMessage.removeListener(onMessage);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Route the popup to the view that matches a restored job. Never
   *  interrupts the user while they are editing settings. */
  function restoreRouteForJob(restoredJob) {
    if (!restoredJob || routeRef.current === 'settings') return;
    const active =
      restoredJob.status === JOB_STATUS.DONE ||
      restoredJob.status === JOB_STATUS.FETCHING ||
      restoredJob.status === JOB_STATUS.PROCESSING;
    if (active) setRoute('extract');
  }

  /* ---------- scanning ---------------------------------------------- */

  const scanPage = useCallback(async () => {
    setScan({ status: 'scanning', items: [], error: '' });
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      setScan({ status: 'error', items: [], error: 'No active tab found.' });
      return;
    }
    const response = await sendToWorker({ type: MSG.SCAN_TAB, tabId: tab.id });
    if (response && response.ok) {
      setScan({ status: 'done', items: response.items, error: '' });
    } else {
      setScan({
        status: 'error',
        items: [],
        error: (response && response.error) || 'Could not reach the extension worker. Try reloading AudioSnap.',
      });
    }
  }, []);

  /* ---------- job actions ------------------------------------------- */

  const pickMedia = (item) => {
    setSelected(item);
    setRoute('extract');
  };

  const startExtraction = async (options) => {
    const response = await sendToWorker({
      type: MSG.START_JOB,
      media: { ...selected, label: selected.pageTitle },
      options,
    });
    if (!response || !response.ok) {
      toast((response && response.error) || 'Could not start the extraction.', 'error');
    }
  };

  const cancelJob = async () => {
    await sendToWorker({ type: MSG.CANCEL_JOB });
    toast('Extraction cancelled.', 'info');
  };

  const downloadResult = async (filename, saveAs) => {
    const response = await sendToWorker({ type: MSG.DOWNLOAD, filename, saveAs });
    if (response && response.ok) {
      toast('Download started.', 'success');
      return true;
    }
    toast((response && response.error) || 'Download failed.', 'error');
    return false;
  };

  const discardResult = async () => {
    await sendToWorker({ type: MSG.DISCARD });
    setJob(null);
    setSelected(null);
    setRoute('home');
    scanPage();
  };

  /* ---------- settings ----------------------------------------------- */

  const changeSettings = async (next) => {
    setSettings(next);
    await chrome.storage.local.set({ [SETTINGS_KEY]: next });
    if (next.theme !== settings.theme) {
      await saveTheme(next.theme);
      setResolvedTheme(applyTheme(next.theme));
    }
  };

  const toggleTheme = async () => {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    await changeSettings({ ...settings, theme: next });
  };

  const clearRecents = async () => {
    await chrome.storage.local.set({ [RECENTS_KEY]: [] });
    setRecents([]);
    toast('History cleared.', 'info');
  };

  /* ---------- render -------------------------------------------------- */

  const jobActive = job && (job.status === JOB_STATUS.FETCHING || job.status === JOB_STATUS.PROCESSING);
  const jobError = job && job.status === JOB_STATUS.ERROR ? job.error?.message : '';

  return (
    <div className="app">
      <Header
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleTheme}
        onOpenSettings={() => setRoute('settings')}
      />

      <main className="app-main">
        {route === 'home' && (
          <>
            <MediaList scan={scan} onScan={scanPage} onPick={pickMedia} />
            <RecentsList recents={recents} />
          </>
        )}

        {route === 'extract' && jobActive && <ProgressView job={job} onCancel={cancelJob} />}

        {route === 'extract' && job && job.status === JOB_STATUS.DONE && (
          <ResultView
            job={job}
            settings={settings}
            themeKey={resolvedTheme}
            onDownload={downloadResult}
            onDiscard={discardResult}
          />
        )}

        {route === 'extract' && !jobActive && (!job || job.status !== JOB_STATUS.DONE) && selected && (
          <ExtractOptions
            key={selected.src + selected.frameId}
            media={selected}
            settings={settings}
            onBack={() => {
              setRoute('home');
              setSelected(null);
            }}
            onStart={startExtraction}
            jobError={jobError || (job && job.status === JOB_STATUS.INTERRUPTED ? job.error?.message : '') || (job && job.status === JOB_STATUS.CANCELLED ? 'The previous extraction was cancelled.' : '')}
          />
        )}

        {route === 'settings' && (
          <SettingsView
            settings={settings}
            onChange={changeSettings}
            onClearRecents={clearRecents}
            onBack={() => setRoute('home')}
          />
        )}
      </main>

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((current) => current.filter((t) => t.id !== id))} />
    </div>
  );
}

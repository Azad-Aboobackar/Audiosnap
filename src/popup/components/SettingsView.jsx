import { AUDIO_FORMATS, BITRATES_KBPS } from '../../media/formats.js';
import { ArrowLeftIcon, TrashIcon } from './icons.jsx';

/**
 * Settings are persisted in chrome.storage.local by App and applied as
 * defaults the next time the options form opens.
 */
export default function SettingsView({ settings, onChange, onClearRecents, onBack }) {
  const set = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    onChange({ ...settings, [key]: value });
  };

  return (
    <section className="settings-panel fade-in">
      <div className="section-head">
        <button type="button" className="link-btn" onClick={onBack}>
          <ArrowLeftIcon width={13} height={13} /> Back
        </button>
        <h2>Settings</h2>
      </div>

      <label className="field">
        <span>Theme</span>
        <select value={settings.theme} onChange={set('theme')}>
          <option value="system">Follow system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>

      <div className="field-row">
        <label className="field">
          <span>Default format</span>
          <select value={settings.format} onChange={set('format')}>
            {AUDIO_FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Default quality</span>
          <select value={String(settings.bitrate)} onChange={(e) => onChange({ ...settings, bitrate: Number(e.target.value) })}>
            {BITRATES_KBPS.map((kbps) => (
              <option key={kbps} value={kbps}>
                {kbps} kbps
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="field">
        <span>File name template</span>
        <input type="text" value={settings.template} onChange={set('template')} spellCheck={false} />
        <span className="hint">{'{title}'} is replaced with the page title.</span>
      </label>

      <label className="check-row">
        <input type="checkbox" checked={settings.saveAs} onChange={set('saveAs')} />
        <span>Ask where to save each file</span>
      </label>

      <div className="settings-danger">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClearRecents}>
          <TrashIcon /> Clear history
        </button>
        <span className="hint">Removes the recent-conversions list (files on disk are untouched).</span>
      </div>
    </section>
  );
}

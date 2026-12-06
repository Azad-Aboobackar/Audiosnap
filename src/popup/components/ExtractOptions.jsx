import { useEffect, useMemo, useState } from 'react';
import { AUDIO_FORMATS, BITRATES_KBPS, getFormat } from '../../media/formats.js';
import { formatDuration, sanitizeFilename } from '../../utils/format.js';
import { ArrowLeftIcon, MusicIcon } from './icons.jsx';

const MIN_CLIP_SECONDS = 0.5;

/**
 * Options form for one extraction: format, quality, trim range and file
 * name. Purely presentational — App validates nothing, the "Start" click
 * produces an options object for the service worker.
 */
export default function ExtractOptions({ media, settings, onBack, onStart, jobError }) {
  const duration = media.duration || 0;

  const [formatId, setFormatId] = useState(settings.format);
  const [bitrate, setBitrate] = useState(settings.bitrate);
  const [trim, setTrim] = useState(false);
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(duration);
  const [filename, setFilename] = useState(() =>
    sanitizeFilename(applyTemplate(settings.template, media)),
  );

  const format = getFormat(formatId);

  // Keep end == duration while trimming is off, so a later toggle starts
  // from the full range.
  useEffect(() => {
    if (!trim) {
      setStartSec(0);
      setEndSec(duration);
    }
  }, [trim, duration]);

  const clipSeconds = useMemo(() => Math.max(0, endSec - startSec), [startSec, endSec]);
  const trimInvalid = trim && (clipSeconds < MIN_CLIP_SECONDS || endSec > duration + 0.01);

  const handleStart = () => {
    if (trimInvalid) return;
    onStart({
      formatId,
      bitrateKbps: format.lossy ? bitrate : 0,
      startSec: trim ? startSec : 0,
      endSec: trim ? Math.min(endSec, duration) : duration,
      filename: sanitizeFilename(filename),
    });
  };

  return (
    <section className="extract-panel fade-in">
      <div className="section-head">
        <button type="button" className="link-btn" onClick={onBack}>
          <ArrowLeftIcon width={13} height={13} /> Back
        </button>
      </div>

      <div className="extract-media">
        <span className="extract-media-icon">
          <MusicIcon width={18} height={18} />
        </span>
        <div>
          <p className="media-title">{media.pageTitle || 'Video'}</p>
          <p className="media-meta">
            {media.width > 0 && `${media.width}×${media.height} · `}
            {duration ? formatDuration(duration) : 'duration unknown'}
          </p>
        </div>
      </div>

      <div className="field-row">
        <label className="field">
          <span>Format</span>
          <select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
            {AUDIO_FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className={`field${format.lossy ? '' : ' field-disabled'}`}>
          <span>Quality</span>
          <select
            value={bitrate}
            onChange={(e) => setBitrate(Number(e.target.value))}
            disabled={!format.lossy}
          >
            {BITRATES_KBPS.map((kbps) => (
              <option key={kbps} value={kbps}>
                {kbps} kbps
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="field">
        <label className="check-row">
          <input
            type="checkbox"
            checked={trim}
            onChange={(e) => setTrim(e.target.checked)}
            disabled={!duration}
          />
          <span>Trim audio</span>
          {trim && <em className="clip-len">clip: {formatDuration(clipSeconds)}</em>}
        </label>

        {trim && (
          <div className="trim fade-in">
            <TrimSlider
              label="Start"
              value={startSec}
              max={duration}
              onChange={(v) => setStartSec(Math.min(v, endSec - MIN_CLIP_SECONDS))}
            />
            <TrimSlider
              label="End"
              value={endSec}
              max={duration}
              onChange={(v) => setEndSec(Math.max(v, startSec + MIN_CLIP_SECONDS))}
            />
            {trimInvalid && (
              <p className="field-error">Choose a range of at least {MIN_CLIP_SECONDS}s inside the video.</p>
            )}
          </div>
        )}
      </div>

      <label className="field">
        <span>File name</span>
        <div className="filename-input">
          <input
            type="text"
            value={filename}
            maxLength={80}
            onChange={(e) => setFilename(e.target.value)}
            spellCheck={false}
          />
          <span className="filename-ext">.{format.ext}</span>
        </div>
      </label>

      {jobError && <p className="banner banner-error">{jobError}</p>}

      <button
        type="button"
        className="btn btn-primary btn-block"
        onClick={handleStart}
        disabled={trimInvalid || !duration}
      >
        <MusicIcon /> Extract audio
      </button>
      {!duration && (
        <p className="hint">This video hasn’t reported its duration yet — play it once on the page and rescan.</p>
      )}
    </section>
  );
}

function TrimSlider({ label, value, max, onChange }) {
  return (
    <div className="trim-row">
      <span className="trim-label">{label}</span>
      <input
        type="range"
        min={0}
        max={max}
        step={0.1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={`Trim ${label.toLowerCase()} time`}
      />
      <input
        className="trim-num"
        type="number"
        min={0}
        max={max}
        step={0.1}
        value={Number(value.toFixed(1))}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={`${label} time in seconds`}
      />
      <span className="trim-clock">{formatDuration(value)}</span>
    </div>
  );
}

/** Apply {title}/{format} tokens from the settings template. */
function applyTemplate(template, media) {
  const title = media.pageTitle || 'audiosnap-audio';
  return String(template || '{title}').replace(/\{title\}/g, title);
}

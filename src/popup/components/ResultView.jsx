import { useEffect, useRef, useState } from 'react';
import Waveform from './Waveform.jsx';
import { formatBytes, formatDuration } from '../../utils/format.js';
import { DownloadIcon, CheckIcon, ArrowLeftIcon } from './icons.jsx';

/**
 * Success state: preview player, waveform, clip facts and the download
 * action. The blob URL was created in the offscreen document; all
 * extension pages share one origin, so it plays here directly.
 */
export default function ResultView({ job, settings, themeKey, onDownload, onDiscard }) {
  const { result } = job;
  const audioRef = useRef(null);
  const [downloadState, setDownloadState] = useState(job.downloaded ? 'done' : 'idle');

  useEffect(() => {
    setDownloadState(job.downloaded ? 'done' : 'idle');
  }, [job.id, job.downloaded]);

  const handleDownload = async () => {
    setDownloadState('working');
    const ok = await onDownload(job.options.filename, settings.saveAs);
    setDownloadState(ok ? 'done' : 'idle');
  };

  return (
    <section className="result-panel fade-in">
      <div className="result-head">
        <span className="result-badge">
          <CheckIcon width={14} height={14} />
        </span>
        <div>
          <p className="state-title">Audio ready</p>
          <p className="state-sub">
            {result.ext.toUpperCase()}
            {job.options.bitrateKbps ? ` · ${job.options.bitrateKbps} kbps` : ''}
            {' · '}
            {formatBytes(result.size)} · {formatDuration(result.clipSeconds)}
          </p>
        </div>
      </div>

      <Waveform src={result.url} themeKey={themeKey} />

      <audio ref={audioRef} controls src={result.url} className="audio-player" preload="metadata" />

      <button type="button" className="btn btn-primary btn-block" onClick={handleDownload} disabled={downloadState === 'working'}>
        <DownloadIcon />
        {downloadState === 'done' ? 'Downloaded — save again?' : 'Download audio'}
      </button>

      <button type="button" className="btn btn-ghost btn-block" onClick={onDiscard}>
        <ArrowLeftIcon /> Extract another video
      </button>

      <p className="hint">The audio stays available until you start a new extraction.</p>
    </section>
  );
}

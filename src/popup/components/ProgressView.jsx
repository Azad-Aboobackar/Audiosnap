import { formatBytes } from '../../utils/format.js';
import { Spinner, XIcon } from './icons.jsx';

/** Shown while the job is fetching or encoding. */
export default function ProgressView({ job, onCancel }) {
  const fetching = job.status === 'fetching';
  const percent = Math.round((job.progress || 0) * 100);

  return (
    <section className="progress-panel fade-in">
      <div className="progress-head">
        <Spinner />
        <div>
          <p className="state-title">{fetching ? 'Downloading video…' : 'Extracting audio…'}</p>
          <p className="state-sub">
            {fetching
              ? job.fetchedBytes
                ? `Downloaded ${formatBytes(job.fetchedBytes)}`
                : 'Reading media from the page'
              : `FFmpeg is decoding and encoding${job.progress > 0 ? ` — ${percent}%` : ''}`}
          </p>
        </div>
      </div>

      <div className={`progress-track${fetching ? ' progress-indeterminate' : ''}`}>
        <div className="progress-fill" style={{ width: `${fetching ? 100 : percent}%` }} />
      </div>

      <p className="hint">
        Everything happens locally in your browser. You can close this popup — the job continues.
      </p>

      <button type="button" className="btn btn-ghost btn-block" onClick={onCancel}>
        <XIcon /> Cancel
      </button>
    </section>
  );
}

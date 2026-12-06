import { formatDuration, hostFromUrl } from '../../utils/format.js';
import { FilmIcon, LockIcon, AlertIcon, Spinner, ScanIcon } from './icons.jsx';

/**
 * Scan result states: scanning / empty / error / list of media cards.
 * Unsupported videos stay visible with a clear reason — no silent drops.
 */
export default function MediaList({ scan, onScan, onPick }) {
  if (scan.status === 'scanning') {
    return (
      <div className="state-card state-center">
        <Spinner />
        <p className="state-title">Scanning page…</p>
        <p className="state-sub">Looking for HTML5 video elements</p>
      </div>
    );
  }

  if (scan.status === 'error') {
    return (
      <div className="state-card state-center">
        <AlertIcon width={22} height={22} className="state-icon state-icon-warn" />
        <p className="state-title">Couldn’t scan this page</p>
        <p className="state-sub">{scan.error}</p>
        <button type="button" className="btn btn-secondary" onClick={onScan}>
          <ScanIcon /> Try again
        </button>
      </div>
    );
  }

  if (scan.items.length === 0) {
    return (
      <div className="state-card state-center">
        <FilmIcon width={22} height={22} className="state-icon" />
        <p className="state-title">No videos found</p>
        <p className="state-sub">
          This page has no HTML5 <code>&lt;video&gt;</code> elements AudioSnap can see. Try a page
          with a direct video player, or rescan after the player loads.
        </p>
        <button type="button" className="btn btn-secondary" onClick={onScan}>
          <ScanIcon /> Scan again
        </button>
      </div>
    );
  }

  return (
    <section className="media-section">
      <div className="section-head">
        <h2>Detected media</h2>
        <button type="button" className="link-btn" onClick={onScan} disabled={scan.status === 'scanning'}>
          <ScanIcon width={13} height={13} /> Rescan
        </button>
      </div>
      <ul className="media-list">
        {scan.items.map((item, i) => (
          <MediaCard key={`${item.frameId}-${item.index}-${i}`} item={item} onPick={onPick} />
        ))}
      </ul>
    </section>
  );
}

function MediaCard({ item, onPick }) {
  const supported = item.support.ok;
  const label = item.src ? decodeURIComponent(item.src.split('/').pop().split('?')[0] || '') : '';

  return (
    <li className={`media-card${supported ? '' : ' media-card-unsupported'}`}>
      <div className="media-thumb">
        {item.thumbnail ? (
          <img src={item.thumbnail} alt="" />
        ) : (
          <span className="thumb-fallback">
            {supported ? <FilmIcon width={20} height={20} /> : <LockIcon width={18} height={18} />}
          </span>
        )}
      </div>

      <div className="media-info">
        <p className="media-title" title={item.src}>
          {label || hostFromUrl(item.src) || 'Video'}
          {!item.isTopFrame && <span className="frame-note"> · iframe</span>}
        </p>
        <p className="media-meta">
          {item.width > 0 && item.height > 0 ? `${item.width}×${item.height}` : 'size unknown'}
          {' · '}
          {item.duration ? formatDuration(item.duration) : 'duration unknown'}
          {hostFromUrl(item.src) ? ` · ${hostFromUrl(item.src)}` : ''}
        </p>
        {!supported && <p className="media-reason">{item.support.reason}</p>}
      </div>

      <div className="media-action">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!supported}
          onClick={() => onPick(item)}
          title={supported ? 'Extract audio from this video' : item.support.reason}
        >
          Extract
        </button>
      </div>
    </li>
  );
}

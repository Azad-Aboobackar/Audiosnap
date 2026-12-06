import { formatBytes, formatDuration, timeAgo } from '../../utils/format.js';
import { ClockIcon } from './icons.jsx';

/**
 * Metadata-only history: AudioSnap never keeps media, so this list
 * records what was downloaded and when — nothing else.
 */
export default function RecentsList({ recents }) {
  if (recents.length === 0) return null;
  return (
    <section className="recents">
      <h2>
        <ClockIcon width={13} height={13} /> Recent conversions
      </h2>
      <ul>
        {recents.slice(0, 5).map((entry) => (
          <li key={entry.id} title={entry.name}>
            <span className="recent-name">
              {entry.name}.{entry.ext}
            </span>
            <span className="recent-meta">
              {formatDuration(entry.clipSeconds)} · {formatBytes(entry.size)} · {timeAgo(entry.at)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

import { Clock } from 'lucide-react';
import { DATA_STATUS, type DataStatus, type TrackingStatus, type VerificationStatus } from '../types';

export function TrackingStatusPill({
  status,
  freshnessSec,
}: {
  status: TrackingStatus;
  freshnessSec?: number;
}) {
  const styles: Record<TrackingStatus, { bg: string; color: string; dot: string; label: string }> = {
    LIVE: {
      bg: 'var(--success-soft)',
      color: 'var(--success)',
      dot: 'var(--success)',
      label: 'LIVE',
    },
    DELAYED: {
      bg: 'var(--warning-soft)',
      color: 'var(--warning)',
      dot: 'var(--warning)',
      label: 'DELAYED',
    },
    SCHEDULED: {
      bg: 'var(--accent-soft)',
      color: 'var(--accent)',
      dot: 'var(--accent)',
      label: 'SCHEDULED',
    },
    SIMULATED: {
      bg: 'var(--sim-soft)',
      color: 'var(--sim)',
      dot: 'var(--sim)',
      label: 'SIMULATED',
    },
    UNAVAILABLE: {
      bg: 'var(--bg-muted)',
      color: 'var(--text-secondary)',
      dot: 'var(--text-secondary)',
      label: 'UNAVAILABLE',
    },
  };

  const s = styles[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase font-mono-num whitespace-nowrap shrink-0"
      style={{ backgroundColor: s.bg, color: s.color }}
    >
      {status === 'SIMULATED' ? (
        <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
      ) : (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: s.dot }}
          aria-hidden="true"
        />
      )}
      <span>{s.label}</span>
      {typeof freshnessSec === 'number' && (status === 'LIVE' || status === 'DELAYED') && (
        <span className="opacity-80">{formatFreshness(freshnessSec)}</span>
      )}
    </span>
  );
}

export function formatFreshness(sec: number): string {
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ago`;
}

export function StatusBadge({
  status,
  verification,
}: {
  status: DataStatus;
  verification?: VerificationStatus;
}) {
  let color = 'var(--text-secondary)';
  let bg = 'var(--bg-muted)';
  if (status === DATA_STATUS.LIVE) {
    color = 'var(--success)';
    bg = 'var(--success-soft)';
  } else if (status === DATA_STATUS.LIVE_FEED_REGISTERED || status === DATA_STATUS.DELAYED || status === DATA_STATUS.ROUTE_ONLY) {
    color = 'var(--warning)';
    bg = 'var(--warning-soft)';
  } else if (status === DATA_STATUS.SCHEDULED) {
    color = 'var(--accent)';
    bg = 'var(--accent-soft)';
  } else if (status === DATA_STATUS.NO_DATA) {
    color = 'var(--danger)';
    bg = 'var(--danger-soft)';
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase whitespace-nowrap shrink-0"
        style={{ color, backgroundColor: bg }}
      >
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
        <span>{status}</span>
      </span>
      {verification && verification !== 'VERIFIED' && (
        <span
          className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase"
          style={{ color: 'var(--danger)', backgroundColor: 'var(--danger-soft)' }}
        >
          {verification}
        </span>
      )}
    </div>
  );
}

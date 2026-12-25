import { TrackingStatusPill } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function AboutPage() {
  useDocumentTitle('About');
  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="surface-card p-6 sm:p-8 space-y-4">
        <h1 className="text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>About IndiaBus</h1>
        <p className="text-sm sm:text-base leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          IndiaBus is an open-standards public bus discovery, GTFS-Realtime live tracking, and RAPTOR
          journey-planning platform for India. It connects a React + TypeScript + Leaflet frontend to a
          Node.js/Express GTFS &amp; GTFS-Realtime protobuf backend with optional Supabase PostgreSQL persistence.
        </p>
      </div>

      <div className="surface-card p-6 space-y-3">
        <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Verified Public Data Sources &amp; Attribution</h2>
        <div className="text-xs sm:text-sm space-y-2" style={{ color: 'var(--text-secondary)' }}>
          <p>
            Static GTFS catalogs and verified third-party GTFS-Realtime mirrors are sourced from{' '}
            <a
              href="https://github.com/reclaimchennai/India_GTFS"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold"
              style={{ color: 'var(--accent)' }}
            >
              reclaimchennai/India_GTFS
            </a>{' '}
            (maps.reclaim.city). Live bus feeds are credited to their respective transit corporations
            and reclaim.city.
          </p>
          <p>
            Live GTFS-Realtime feeds are polled server-side every 15 seconds and cached for users, respecting
            upstream terms. Raw vehicle positions belong to their respective transit operators.
          </p>
          <p>
            Delhi Transport Stack / OTD (approval-based official key) is also supported natively on the backend via{' '}
            <code className="font-mono-num">DELHI_OTD_RT_URL</code> and{' '}
            <code className="font-mono-num">DELHI_OTD_API_KEY</code>.
          </p>
        </div>
      </div>

      <div className="surface-card p-6 space-y-2">
        <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Tracking Status Definitions</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
          <div className="surface-muted p-3 space-y-1">
            <TrackingStatusPill status="LIVE" />
            <p style={{ color: 'var(--text-secondary)' }}>Real GTFS-RT GPS position fresher than the configured threshold (default 180s).</p>
          </div>
          <div className="surface-muted p-3 space-y-1">
            <TrackingStatusPill status="DELAYED" />
            <p style={{ color: 'var(--text-secondary)' }}>Real GPS fix received, but older than the freshness threshold.</p>
          </div>
          <div className="surface-muted p-3 space-y-1">
            <TrackingStatusPill status="SCHEDULED" />
            <p style={{ color: 'var(--text-secondary)' }}>Static GTFS timetable only — no public live GPS feed is available for this operator.</p>
          </div>
          <div className="surface-muted p-3 space-y-1">
            <TrackingStatusPill status="UNAVAILABLE" />
            <p style={{ color: 'var(--text-secondary)' }}>No usable static or live tracking feed is currently responding.</p>
          </div>
          <div className="surface-muted p-3 space-y-1 sm:col-span-2">
            <TrackingStatusPill status="SIMULATED" />
            <p style={{ color: 'var(--text-secondary)' }}>Calculated from a sample timetable clock (for example, Kanpur sample dataset). Not a real bus position, GPS fix, or live feed.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

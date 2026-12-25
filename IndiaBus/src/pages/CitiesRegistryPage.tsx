import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, ExternalLink, RefreshCw, Search } from 'lucide-react';
import { StatusBadge, TrackingStatusPill } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  syncCityBusFeed,
  type CatalogResponse,
  type LiveFeedHealthSummary,
} from '../services/transitApi';
import { sanitizeHttpUrl } from '../utils/gtfs';
import type { CityRecord, GtfsDataset } from '../types';

export function CitiesRegistryPage({
  cities,
  dataset,
  catalog,
  liveStatuses,
  sessionAdminKey,
  onRefreshCatalog,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  liveStatuses: LiveFeedHealthSummary[];
  sessionAdminKey: string;
  onRefreshCatalog: () => void;
}) {
  useDocumentTitle('Cities');
  const [filterMode, setFilterMode] = useState<'ALL' | 'LIVE' | 'STATIC'>('ALL');
  const [query, setQuery] = useState<string>('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const statusById = useMemo(() => new Map(liveStatuses.map((s) => [s.id, s])), [liveStatuses]);
  const syncedSet = useMemo(() => new Set((catalog?.syncedFeeds || []).map((s) => s.feedId)), [catalog]);

  const feeds = catalog?.coveredBusFeeds || [];
  const filteredFeeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    return feeds.filter((f) => {
      if (filterMode === 'LIVE' && !f.hasLiveFeed) return false;
      if (filterMode === 'STATIC' && f.hasLiveFeed) return false;
      if (
        q &&
        !f.name.toLowerCase().includes(q) &&
        !f.state.toLowerCase().includes(q) &&
        !f.id.toLowerCase().includes(q) &&
        !f.agencies.some((a) => a.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [feeds, filterMode, query]);

  const handleSync = async (feedId: string) => {
    setSyncingId(feedId);
    setSyncMsg(null);
    try {
      const res = await syncCityBusFeed(feedId, { adminKey: sessionAdminKey });
      setSyncMsg(`Synced ${res.name}: ${res.routesCount.toLocaleString()} routes, ${res.stopsCount.toLocaleString()} stops.`);
      onRefreshCatalog();
    } catch (e) {
      setSyncMsg(`Sync failed for ${feedId}: ${e instanceof Error ? e.message : 'Admin key or ALLOW_DEV_SYNC required'}`);
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
            Indian Bus Data Source Registry
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Transparent provenance across {feeds.length || cities.length} indexed bus feeds (
            {feeds.filter((f) => f.hasLiveFeed).length} with live GTFS-Realtime positions).
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshCatalog}
          className="ui-btn px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Catalog</span>
        </button>
      </div>

      <div className="surface-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
          <input
            aria-label="Filter cities and operators"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search city, state, or operator (e.g., BMTC, DTC, UPSRTC, BEST)…"
            className="ui-input w-full pl-9 pr-3.5 py-2 text-sm"
          />
        </div>
        <div className="inline-flex items-center gap-1" role="group" aria-label="Filter feeds by type">
          {(['ALL', 'LIVE', 'STATIC'] as const).map((m) => (
            <button
              type="button"
              key={m}
              onClick={() => setFilterMode(m)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                filterMode === m ? 'ui-tab-active' : 'ui-btn'
              }`}
            >
              {m === 'ALL' ? 'All Feeds' : m === 'LIVE' ? 'Live GPS' : 'Schedule-Only'}
            </button>
          ))}
        </div>
      </div>

      {syncMsg && (
        <div role="status" className="surface-card p-3.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
          {syncMsg}
        </div>
      )}

      {feeds.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredFeeds.map((f) => {
            const rt = statusById.get(f.id);
            const safeUrl = f.sourceUrl ? sanitizeHttpUrl(f.sourceUrl) : null;
            const isSynced = syncedSet.has(f.id);
            return (
              <article key={f.id} className="surface-card surface-card-hover p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {f.name}
                      </h2>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {f.state}
                      </p>
                    </div>
                    <TrackingStatusPill
                      status={
                        f.hasLiveFeed
                          ? rt?.trackingStatus || 'UNAVAILABLE'
                          : f.hasStaticFeed
                          ? 'SCHEDULED'
                          : 'UNAVAILABLE'
                      }
                    />
                  </div>

                  {f.isMixedMode && (
                    <p className="text-[11px] font-medium" style={{ color: 'var(--warning)' }}>
                      Multi-mode archive (bus routes only)
                    </p>
                  )}

                  <div className="space-y-1 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
                    <div style={{ color: 'var(--text-primary)' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Agencies: </span>
                      {f.agencies.join(', ') || f.name}
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>
                      License: {f.license}
                    </div>
                    <div className="font-mono-num flex flex-wrap gap-x-3 gap-y-0.5 pt-1" style={{ color: 'var(--text-secondary)' }}>
                      <span>{f.routesCount !== null ? `${f.routesCount.toLocaleString()} routes` : 'No static zip'}</span>
                      {f.stopsCount !== null && <span>{f.stopsCount.toLocaleString()} stops</span>}
                      {rt?.vehicles !== null && rt?.vehicles !== undefined && (
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {rt.vehicles.toLocaleString()}{' '}
                          {rt.trackingStatus === 'LIVE'
                            ? 'live'
                            : rt.trackingStatus === 'DELAYED'
                            ? 'delayed'
                            : 'vehicles'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t" style={{ borderColor: 'var(--border-color)' }}>
                  <div className="flex items-center gap-3">
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium inline-flex items-center gap-1 underline whitespace-nowrap"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span>Source</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {f.hasStaticFeed && (
                      <button
                        type="button"
                        disabled={syncingId === f.id}
                        onClick={() => void handleSync(f.id)}
                        className="ui-btn px-2.5 py-1 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        style={{ color: isSynced ? 'var(--success)' : 'var(--accent)' }}
                      >
                        <Download className="w-3 h-3" />
                        <span>{syncingId === f.id ? 'Syncing…' : isSynced ? 'Synced' : 'Sync'}</span>
                      </button>
                    )}
                  </div>
                  <Link
                    to={`/live-map?city=${encodeURIComponent(f.id)}`}
                    className="ui-btn-primary px-3 py-1.5 text-xs no-underline whitespace-nowrap"
                  >
                    Open map
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {cities.map((city) => {
            const cityRoutes = dataset.routes.filter((r) => r.cityId === city.id).length;
            const cityStops = dataset.stops.filter((s) => s.cityId === city.id).length;
            const safeSourceUrl = sanitizeHttpUrl(city.sourceUrl);
            return (
              <article key={city.id} className="surface-card surface-card-hover p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {city.name}
                      </h2>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {city.state}
                      </p>
                    </div>
                    <StatusBadge status={city.status} verification={city.verificationStatus} />
                  </div>

                  <div className="space-y-1 text-xs pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
                    <div style={{ color: 'var(--text-primary)' }}>{city.operator}</div>
                    <div style={{ color: 'var(--text-secondary)' }}>{city.dataFreshness}</div>
                    <div className="font-mono-num flex gap-x-3 pt-1" style={{ color: 'var(--text-secondary)' }}>
                      <span>{cityRoutes} routes</span>
                      <span>{cityStops} stops</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t" style={{ borderColor: 'var(--border-color)' }}>
                  {safeSourceUrl ? (
                    <a
                      href={safeSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs underline inline-flex items-center gap-1 whitespace-nowrap"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <span>Source</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span />
                  )}
                  <Link
                    to={`/live-map?city=${encodeURIComponent(city.id)}`}
                    className="ui-btn-primary px-3 py-1.5 text-xs no-underline whitespace-nowrap"
                  >
                    Open map
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

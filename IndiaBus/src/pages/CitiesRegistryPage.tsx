import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, ExternalLink, RefreshCw } from 'lucide-react';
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
        <input
          aria-label="Filter cities and operators"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search city, state, or operator (e.g., BMTC, DTC, UPSRTC, BEST)…"
          className="ui-input flex-1 min-w-[220px] px-3.5 py-2 text-sm"
        />
        <div className="surface-muted p-1 inline-flex items-center gap-1">
          {(['ALL', 'LIVE', 'STATIC'] as const).map((m) => (
            <button
              type="button"
              key={m}
              onClick={() => setFilterMode(m)}
              className={`px-3 py-1 text-xs font-bold border-none cursor-pointer rounded-lg ${
                filterMode === m ? 'ui-tab-active' : 'bg-transparent'
              }`}
              style={filterMode === m ? undefined : { color: 'var(--text-secondary)' }}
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
        <div className="overflow-x-auto border-t" style={{ borderColor: 'var(--border-color)' }}>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b text-left text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                <th className="py-2.5 pr-4 font-medium">Feed</th>
                <th className="py-2.5 pr-4 font-medium">Status</th>
                <th className="py-2.5 pr-4 font-medium hidden md:table-cell">Agencies &amp; license</th>
                <th className="py-2.5 pr-4 font-medium text-right hidden sm:table-cell">Coverage</th>
                <th className="py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredFeeds.map((f) => {
                const rt = statusById.get(f.id);
                const safeUrl = f.sourceUrl ? sanitizeHttpUrl(f.sourceUrl) : null;
                const isSynced = syncedSet.has(f.id);
                return (
                  <tr key={f.id} className="border-b align-top" style={{ borderColor: 'var(--border-color)' }}>
                    <td className="py-3 pr-4">
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{f.name}</div>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>{f.state}</div>
                      {f.isMixedMode && (
                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--warning)' }}>
                          Multi-mode archive (bus routes only)
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <TrackingStatusPill
                        status={
                          f.hasLiveFeed
                            ? rt?.trackingStatus || 'UNAVAILABLE'
                            : f.hasStaticFeed
                            ? 'SCHEDULED'
                            : 'UNAVAILABLE'
                        }
                      />
                    </td>
                    <td className="py-3 pr-4 text-xs hidden md:table-cell">
                      <div style={{ color: 'var(--text-primary)' }}>{f.agencies.join(', ') || f.name}</div>
                      <div style={{ color: 'var(--text-secondary)' }}>{f.license}</div>
                    </td>
                    <td className="py-3 pr-4 text-right text-xs font-mono-num hidden sm:table-cell" style={{ color: 'var(--text-secondary)' }}>
                      <div>{f.routesCount !== null ? `${f.routesCount.toLocaleString()} routes` : 'No static zip'}</div>
                      {f.stopsCount !== null && <div>{f.stopsCount.toLocaleString()} stops</div>}
                      {rt?.vehicles !== null && rt?.vehicles !== undefined && (
                        <div style={{ color: 'var(--text-primary)' }}>
                          {rt.vehicles.toLocaleString()}{' '}
                          {rt.trackingStatus === 'LIVE'
                            ? 'live'
                            : rt.trackingStatus === 'DELAYED'
                            ? 'delayed'
                            : 'vehicles'}
                        </div>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-2">
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-medium inline-flex items-center gap-1 underline"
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
                            className="ui-btn px-2.5 py-1 text-xs font-medium inline-flex items-center gap-1"
                            style={{ color: isSynced ? 'var(--success)' : 'var(--accent)' }}
                          >
                            <Download className="w-3 h-3" />
                            <span>{syncingId === f.id ? 'Syncing…' : isSynced ? 'Synced' : 'Sync'}</span>
                          </button>
                        )}
                        <Link
                          to={`/live-map?city=${encodeURIComponent(f.id)}`}
                          className="ui-btn-primary px-2.5 py-1 text-xs no-underline"
                        >
                          Open map
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto border-t" style={{ borderColor: 'var(--border-color)' }}>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b text-left text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                <th className="py-2.5 pr-4 font-medium">City</th>
                <th className="py-2.5 pr-4 font-medium">Status</th>
                <th className="py-2.5 pr-4 font-medium hidden md:table-cell">Operator &amp; freshness</th>
                <th className="py-2.5 pr-4 font-medium text-right hidden sm:table-cell">Local data</th>
                <th className="py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {cities.map((city) => {
                const cityRoutes = dataset.routes.filter((r) => r.cityId === city.id).length;
                const cityStops = dataset.stops.filter((s) => s.cityId === city.id).length;
                const safeSourceUrl = sanitizeHttpUrl(city.sourceUrl);
                return (
                  <tr key={city.id} className="border-b align-top" style={{ borderColor: 'var(--border-color)' }}>
                    <td className="py-3 pr-4">
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{city.name}</div>
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>{city.state}</div>
                    </td>
                    <td className="py-3 pr-4">
                      <StatusBadge status={city.status} verification={city.verificationStatus} />
                    </td>
                    <td className="py-3 pr-4 text-xs hidden md:table-cell">
                      <div style={{ color: 'var(--text-primary)' }}>{city.operator}</div>
                      <div style={{ color: 'var(--text-secondary)' }}>{city.dataFreshness}</div>
                    </td>
                    <td className="py-3 pr-4 text-right text-xs font-mono-num hidden sm:table-cell" style={{ color: 'var(--text-secondary)' }}>
                      <div>{cityRoutes} routes</div>
                      <div>{cityStops} stops</div>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {safeSourceUrl && (
                          <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer" className="text-xs underline inline-flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                            Source <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <Link
                          to={`/live-map?city=${encodeURIComponent(city.id)}`}
                          className="ui-btn-primary px-2.5 py-1 text-xs no-underline"
                        >
                          Open map
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

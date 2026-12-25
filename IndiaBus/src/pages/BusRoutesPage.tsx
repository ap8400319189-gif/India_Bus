import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { StatusBadge, TrackingStatusPill } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  searchBackendRoutes,
  type CatalogResponse,
  type LiveFeedHealthSummary,
} from '../services/transitApi';
import type { CityRecord, GtfsDataset } from '../types';

export function BusRoutesPage({
  cities,
  dataset,
  catalog,
  liveStatuses,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  liveStatuses: LiveFeedHealthSummary[];
}) {
  useDocumentTitle('Bus Routes');
  const [sourceMode, setSourceMode] = useState<'local' | string>('local');
  const [localCityFilter, setLocalCityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [originFilter, setOriginFilter] = useState<string>('');
  const [destFilter, setDestFilter] = useState<string>('');
  const [backendRoutes, setBackendRoutes] = useState<
    {
      route_id: string;
      route_short_name: string;
      route_long_name: string;
      route_color: string;
      operator: string;
      origin: string | null;
      destination: string | null;
      distance_km: number | null;
      duration_min: number | null;
      trips_count: number;
      stops_count: number;
    }[]
  >([]);
  const [backendTotal, setBackendTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [err, setErr] = useState<string | null>(null);

  const syncedFeeds = catalog?.syncedFeeds || [];
  const activeCatalogFeed = useMemo(
    () => catalog?.coveredBusFeeds.find((f) => f.id === sourceMode),
    [catalog, sourceMode]
  );
  const activeRtStatus = useMemo(
    () => liveStatuses.find((s) => s.id === sourceMode),
    [liveStatuses, sourceMode]
  );
  const localCities = useMemo(() => {
    const ids = new Set(dataset.routes.map((r) => r.cityId));
    return Array.from(ids);
  }, [dataset.routes]);

  const localFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const oq = originFilter.trim().toLowerCase();
    const dq = destFilter.trim().toLowerCase();
    return dataset.routes.filter((r) => {
      if (localCityFilter !== 'all' && r.cityId !== localCityFilter) return false;
      if (
        q &&
        !r.route_short_name.toLowerCase().includes(q) &&
        !r.route_long_name.toLowerCase().includes(q) &&
        !r.operator.toLowerCase().includes(q) &&
        !r.route_id.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (oq && !(r.origin || r.route_long_name).toLowerCase().includes(oq)) return false;
      if (dq && !(r.destination || r.route_long_name).toLowerCase().includes(dq)) return false;
      return true;
    });
  }, [dataset.routes, localCityFilter, searchQuery, originFilter, destFilter]);

  useEffect(() => {
    if (sourceMode === 'local') {
      setErr(null);
      setBackendRoutes([]);
      setBackendTotal(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr(null);
    const timer = window.setTimeout(() => {
      searchBackendRoutes(sourceMode, {
        q: searchQuery,
        origin: originFilter,
        destination: destFilter,
        limit: 48,
      })
        .then((res) => {
          if (cancelled) return;
          setBackendRoutes(res.routes);
          setBackendTotal(res.total);
        })
        .catch((e) => {
          if (!cancelled) setErr(e instanceof Error ? e.message : 'Search failed');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sourceMode, searchQuery, originFilter, destFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
          Bus Route Explorer
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Search by route number, bus name, operator, starting point, or destination.
        </p>
      </div>

      <div className="surface-card p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        <select
          aria-label="Select route dataset"
          value={sourceMode}
          onChange={(e) => {
            setSourceMode(e.target.value);
            setLocalCityFilter('all');
          }}
          className="ui-input px-3.5 py-2 text-sm font-semibold cursor-pointer"
        >
          <option value="local">Local Browser Dataset ({dataset.routes.length} routes)</option>
          {syncedFeeds.map((f) => (
            <option key={f.feedId} value={f.feedId}>
              Backend: {f.name} ({f.routesCount.toLocaleString()} routes)
            </option>
          ))}
          {syncedFeeds.length === 0 &&
            cities
              .filter((c) => c.hasLiveFeed)
              .map((c) => (
                <option key={c.id} value={c.id} disabled>
                  {c.name} (sync in Admin first)
                </option>
              ))}
        </select>
        {sourceMode === 'local' && localCities.length > 1 && (
          <select
            aria-label="Filter local routes by city"
            value={localCityFilter}
            onChange={(e) => setLocalCityFilter(e.target.value)}
            className="ui-input px-3.5 py-2 text-sm font-semibold cursor-pointer"
          >
            <option value="all">All Local Cities ({localCities.length})</option>
            {localCities.map((cid) => (
              <option key={cid} value={cid}>
                {cities.find((c) => c.id === cid)?.name || cid}
              </option>
            ))}
          </select>
        )}
        <input
          aria-label="Search route number or name"
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Route number, name, or operator…"
          className="ui-input px-3.5 py-2 text-sm"
        />
        <input
          aria-label="Filter by origin stop"
          type="text"
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value)}
          placeholder="Starting location…"
          className="ui-input px-3.5 py-2 text-sm"
        />
        <input
          aria-label="Filter by destination stop"
          type="text"
          value={destFilter}
          onChange={(e) => setDestFilter(e.target.value)}
          placeholder="Destination…"
          className="ui-input px-3.5 py-2 text-sm"
        />
      </div>

      {err && (
        <div role="alert" className="surface-card p-4 text-xs font-semibold" style={{ color: 'var(--danger)' }}>
          {err}
        </div>
      )}

      {sourceMode === 'local' ? (
        localFiltered.length === 0 ? (
          <div className="surface-card p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No matching routes in local dataset. Try clearing filters or syncing a city feed in Admin.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {localFiltered.map((rt) => {
              const tripCount = dataset.trips.filter((t) => t.route_id === rt.route_id).length;
              return (
                <div key={rt.route_id} className="surface-card p-5 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="font-mono-num text-sm font-bold px-2.5 py-1 rounded-lg text-white"
                        style={{ backgroundColor: rt.route_color }}
                      >
                        {rt.route_short_name}
                      </span>
                      <StatusBadge status={rt.status} verification={rt.verificationStatus} />
                    </div>
                    <h3 className="text-base font-bold mt-3" style={{ color: 'var(--text-primary)' }}>
                      {rt.route_long_name}
                    </h3>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                      {rt.operator} • {tripCount} scheduled trip{tripCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <Link
                    to={`/routes/local/${encodeURIComponent(rt.route_id)}`}
                    className="ui-btn-primary w-full py-2 text-xs text-center no-underline"
                  >
                    View Corridor &amp; Timetable
                  </Link>
                </div>
              );
            })}
          </div>
        )
      ) : loading ? (
        <div className="surface-card p-8 text-center text-sm flex items-center justify-center gap-2" style={{ color: 'var(--text-secondary)' }}>
          <RefreshCw className="w-4 h-4 animate-spin" style={{ color: 'var(--accent)' }} />
          <span>Searching backend GTFS routes…</span>
        </div>
      ) : backendRoutes.length === 0 ? (
        <div className="surface-card p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
          No matching routes found ({backendTotal} matches).
        </div>
      ) : (
        <>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Showing {backendRoutes.length} of {backendTotal.toLocaleString()} matching routes
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {backendRoutes.map((rt) => (
              <div key={rt.route_id} className="surface-card p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="font-mono-num text-sm font-bold px-2.5 py-1 rounded-lg text-white"
                      style={{ backgroundColor: rt.route_color || '#2563EB' }}
                    >
                      {rt.route_short_name}
                    </span>
                    <TrackingStatusPill
                      status={
                        activeCatalogFeed?.hasLiveFeed
                          ? activeRtStatus?.trackingStatus || 'SCHEDULED'
                          : 'SCHEDULED'
                      }
                    />
                  </div>
                  <h3 className="text-base font-bold mt-3" style={{ color: 'var(--text-primary)' }}>
                    {rt.route_long_name}
                  </h3>
                  {(rt.origin || rt.destination) && (
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                      {rt.origin || '—'} → {rt.destination || '—'}
                    </p>
                  )}
                  <p className="text-[11px] font-mono-num mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {rt.stops_count} stops • {rt.trips_count} trips
                    {typeof rt.distance_km === 'number' ? ` • ${rt.distance_km.toFixed(1)} km` : ''}
                    {typeof rt.duration_min === 'number' ? ` • ${rt.duration_min} min` : ''}
                  </p>
                </div>
                <Link
                  to={`/routes/${encodeURIComponent(sourceMode)}/${encodeURIComponent(rt.route_id)}`}
                  className="ui-btn-primary w-full py-2 text-xs text-center no-underline"
                >
                  {activeCatalogFeed?.hasLiveFeed ? 'Track Live & Timetable' : 'View Stops & Timetable'}
                </Link>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

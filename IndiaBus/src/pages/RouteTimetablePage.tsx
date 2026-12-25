import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Radio,
  RefreshCw,
  Route as RouteIcon,
} from 'lucide-react';
import { IndiaBusMap } from '../components/IndiaBusMap';
import { CITY_CENTERS } from '../components/LiveMapPage';
import { StatusBadge, TrackingStatusPill, formatFreshness } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  fetchBackendRouteDetail,
  fetchLiveBuses,
  type RouteDetailResponse,
} from '../services/transitApi';
import { formatSecToHhMm } from '../utils/gtfs';
import {
  DATA_STATUS,
  type GtfsDataset,
  type GtfsRoute,
  type GtfsStop,
  type LatLngTuple,
  type LiveVehicleObservation,
} from '../types';

export function RouteTimetablePage({
  dataset,
  liveVehicles,
  mode,
}: {
  dataset: GtfsDataset;
  liveVehicles: LiveVehicleObservation[];
  mode: 'local' | 'backend';
}) {
  const params = useParams<{ feedId?: string; routeId?: string }>();
  const feedId = mode === 'backend' ? params.feedId : undefined;
  const routeId = params.routeId || '';

  const [backendDetail, setBackendDetail] = useState<RouteDetailResponse | null>(null);
  const [backendLive, setBackendLive] = useState<LiveVehicleObservation[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [err, setErr] = useState<string | null>(null);
  const [selectedTripIdx, setSelectedTripIdx] = useState<number>(0);

  const localRoute = useMemo(
    () => (mode === 'local' ? dataset.routes.find((r) => r.route_id === routeId) : undefined),
    [mode, routeId, dataset.routes]
  );

  const titleLabel =
    mode === 'backend'
      ? backendDetail?.route.route_short_name
        ? `Route ${backendDetail.route.route_short_name}`
        : `Route ${routeId}`
      : localRoute
      ? `Route ${localRoute.route_short_name}`
      : 'Route Not Found';
  useDocumentTitle(titleLabel);

  const routeTrips = useMemo(
    () => (localRoute ? dataset.trips.filter((t) => t.route_id === localRoute.route_id) : []),
    [localRoute, dataset.trips]
  );
  const [selectedTripId, setSelectedTripId] = useState<string>(routeTrips[0]?.trip_id || '');
  useEffect(() => {
    setSelectedTripId(routeTrips[0]?.trip_id || '');
  }, [localRoute?.route_id, routeTrips]);

  useEffect(() => {
    setSelectedTripIdx(0);
    setBackendDetail(null);
    setBackendLive([]);
    if (!feedId || !routeId) {
      setLoading(false);
      setErr(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr(null);
    fetchBackendRouteDetail(feedId, routeId)
      .then((res) => {
        if (!cancelled) setBackendDetail(res);
      })
      .catch((e) => {
        if (!cancelled) setErr(e instanceof Error ? e.message : 'Unable to load route details from backend');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const loadRouteLive = () => {
      fetchLiveBuses(feedId, undefined, { routeId })
        .then((res) => {
          if (cancelled) return;
          const feedTsMs = (res.feedTimestamp || Math.floor(Date.now() / 1000)) * 1000;
          setBackendLive(
            res.mode === 'live'
              ? res.vehicles.map((v) => ({
                  ...v,
                  routeNumber: v.routeShortName || v.routeId,
                  feedTimestamp: feedTsMs,
                }))
              : []
          );
        })
        .catch(() => {
          if (!cancelled) setBackendLive([]);
        });
    };
    loadRouteLive();
    const id = window.setInterval(loadRouteLive, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [feedId, routeId]);

  if (mode === 'backend' && feedId) {
    if (loading && !backendDetail) {
      return (
        <div className="surface-card p-10 text-center space-y-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          <RefreshCw className="w-5 h-5 mx-auto animate-spin" style={{ color: 'var(--accent)' }} />
          <div>Loading route timetable and live vehicles…</div>
        </div>
      );
    }

    if (err || !backendDetail) {
      return (
        <div className="space-y-4">
          <Link to="/routes" className="ui-btn px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 no-underline">
            <ArrowLeft className="w-4 h-4" /> Back to Routes
          </Link>
          <div className="surface-card p-8 text-center text-sm space-y-2">
            <AlertTriangle className="w-6 h-6 mx-auto" style={{ color: 'var(--warning)' }} />
            <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
              Static Route Timetable Not Synced Yet
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {err || `Sync "${feedId}" in Cities or Admin to view full stops, times, and shape geometry.`}
            </p>
          </div>
        </div>
      );
    }

    const r = backendDetail.route;
    const activeTrip = backendDetail.trips[selectedTripIdx] || backendDetail.trips[0];
    const hasFreshLive = backendLive.some((v) => v.trackingStatus === 'LIVE');
    const mapRoute: GtfsRoute = {
      route_id: r.route_id,
      route_short_name: r.route_short_name,
      route_long_name: r.route_long_name,
      route_type: r.route_type,
      route_color: r.route_color,
      cityId: backendDetail.feedId,
      operator: r.operator,
      status: hasFreshLive ? DATA_STATUS.LIVE : backendLive.length > 0 ? DATA_STATUS.DELAYED : DATA_STATUS.SCHEDULED,
      verificationStatus: 'UNVERIFIED',
      origin: r.origin,
      destination: r.destination,
      distanceKm: r.distance_km,
      durationMin: r.duration_min,
      shapeCoords: r.shapeCoords,
    };
    const centerPt: LatLngTuple =
      r.shapeCoords[0] ||
      (backendLive[0]
        ? [backendLive[0].lat, backendLive[0].lng]
        : CITY_CENTERS[backendDetail.feedId]?.center || [22.5937, 78.9629]);

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/routes" className="ui-btn px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 no-underline">
            <ArrowLeft className="w-4 h-4" /> Back to Routes
          </Link>
          <TrackingStatusPill
            status={hasFreshLive ? 'LIVE' : backendLive.length > 0 ? 'DELAYED' : 'SCHEDULED'}
          />
        </div>

        <div className="surface-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div
              className="min-w-[3.5rem] max-w-[180px] h-12 px-3 rounded-2xl flex items-center justify-center font-mono-num text-sm font-extrabold text-white shrink-0 truncate"
              style={{ backgroundColor: r.route_color || '#2563EB' }}
              title={r.route_short_name}
            >
              <span className="truncate">{r.route_short_name}</span>
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {r.route_long_name}
              </h1>
              <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                {r.operator}
                {typeof r.distance_km === 'number' ? ` • ${r.distance_km.toFixed(1)} km` : ''}
                {typeof r.duration_min === 'number' ? ` • ~${r.duration_min} min` : ''}
              </p>
            </div>
          </div>

          <div className="surface-muted px-4 py-3 text-xs space-y-1">
            {backendLive.length > 0 ? (
              <>
                <div
                  className="font-bold flex items-center gap-1.5"
                  style={{ color: hasFreshLive ? 'var(--success)' : 'var(--warning)' }}
                >
                  <Radio className={`w-3.5 h-3.5 ${hasFreshLive ? 'animate-pulse' : ''}`} />
                  <span>
                    {backendLive.length} {hasFreshLive ? 'Tracked' : 'Delayed'} Vehicle{backendLive.length === 1 ? '' : 's'} on Route
                  </span>
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  Freshest fix: {formatFreshness(Math.min(...backendLive.map((v) => v.freshnessSec)))}
                </div>
              </>
            ) : (
              <>
                <div className="font-bold flex items-center gap-1.5" style={{ color: 'var(--warning)' }}>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>No Live Buses Reported on This Route Right Now</span>
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>Showing static GTFS stops &amp; timetable.</div>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 surface-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <RouteIcon className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>Stops &amp; Schedule</span>
              </h2>
              {backendDetail.trips.length > 1 && (
                <select
                  aria-label="Select direction or trip"
                  value={selectedTripIdx}
                  onChange={(e) => setSelectedTripIdx(Number(e.target.value))}
                  className="ui-input px-2.5 py-1 text-xs font-mono-num"
                >
                  {backendDetail.trips.map((t, idx) => (
                    <option key={t.trip_id} value={idx}>
                      {t.headsign || t.trip_id} {t.direction_id === 1 ? '(Rev)' : '(Fwd)'}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {activeTrip ? (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {activeTrip.stops.map((st, idx) => (
                  <div key={`${st.stop_id}-${st.stop_sequence}`} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-6 h-6 surface-muted flex items-center justify-center font-mono-num text-[11px] font-bold shrink-0"
                        style={{ color: 'var(--accent)' }}
                      >
                        {idx + 1}
                      </span>
                      <span className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                        {st.stop_name}
                      </span>
                    </div>
                    <span className="font-mono-num text-xs shrink-0" style={{ color: 'var(--text-secondary)' }}>
                      {st.departure_time || st.arrival_time || '—'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                No stop timetable rows included in this feed for this route.
              </div>
            )}
          </div>

          <div className="lg:col-span-7">
            <IndiaBusMap
              center={centerPt}
              zoom={12}
              heightClass="h-[480px]"
              dataset={dataset}
              routes={[mapRoute]}
              stops={[]}
              liveVehicles={backendLive}
              selectedRouteId={r.route_id}
            />
          </div>
        </div>
      </div>
    );
  }

  // Local route not found
  if (!localRoute) {
    return (
      <div className="space-y-4 max-w-lg mx-auto py-12 text-center">
        <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
          Local route not found
        </h1>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          No local route matches &ldquo;{routeId}&rdquo;. It may require importing a GTFS ZIP in Admin.
        </p>
        <Link to="/routes" className="ui-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 no-underline">
          <ArrowLeft className="w-4 h-4" /> Back to Routes
        </Link>
      </div>
    );
  }

  const stopsMap = new Map(dataset.stops.map((s) => [s.stop_id, s]));
  const orderedStopTimes = dataset.stopTimes
    .filter((st) => st.trip_id === selectedTripId)
    .sort((a, b) => a.stop_sequence - b.stop_sequence);
  const routeStops = orderedStopTimes
    .map((st) => stopsMap.get(st.stop_id))
    .filter((s): s is GtfsStop => Boolean(s));
  const routeLiveVehicles = liveVehicles.filter((v) => v.routeId === localRoute.route_id);
  const firstStop = routeStops[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/routes" className="ui-btn px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 no-underline">
          <ArrowLeft className="w-4 h-4" /> Back to Routes
        </Link>
        <StatusBadge status={localRoute.status} verification={localRoute.verificationStatus} />
      </div>

      <div className="surface-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div
            className="min-w-[3.5rem] max-w-[180px] h-12 px-3 rounded-2xl flex items-center justify-center font-mono-num text-sm font-extrabold text-white shrink-0 truncate"
            style={{ backgroundColor: localRoute.route_color }}
            title={localRoute.route_short_name}
          >
            <span className="truncate">{localRoute.route_short_name}</span>
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
              {localRoute.route_long_name}
            </h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>{localRoute.operator}</p>
          </div>
        </div>

        <div className="surface-muted px-4 py-3 text-xs space-y-1">
          {routeLiveVehicles.length > 0 ? (
            <>
              <div className="font-bold flex items-center gap-1.5" style={{ color: 'var(--success)' }}>
                <Radio className="w-3.5 h-3.5 animate-pulse" />
                <span>{routeLiveVehicles.length} Live Vehicle{routeLiveVehicles.length === 1 ? '' : 's'} Tracked</span>
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>Live GPS observations overlaid on map.</div>
            </>
          ) : (
            <>
              <div className="font-bold flex items-center gap-1.5" style={{ color: 'var(--warning)' }}>
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>No Live GPS Observations — Static Timetable Only</span>
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>Showing actual GTFS stop sequence &amp; scheduled times.</div>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 surface-card p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Trip Timetable</h2>
            {routeTrips.length > 1 && (
              <select
                aria-label="Select trip"
                value={selectedTripId}
                onChange={(e) => setSelectedTripId(e.target.value)}
                className="ui-input px-3 py-1 text-xs font-mono-num"
              >
                {routeTrips.map((t) => (
                  <option key={t.trip_id} value={t.trip_id}>
                    {t.trip_id} {t.direction_id === 1 ? '(Rev)' : '(Fwd)'}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-3">
            {orderedStopTimes.map((st, idx) => {
              const stop = stopsMap.get(st.stop_id);
              return (
                <div key={`${st.trip_id}-${st.stop_sequence}`} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span
                      className="w-6 h-6 surface-muted flex items-center justify-center font-mono-num text-[11px] font-bold"
                      style={{ color: 'var(--accent)' }}
                    >
                      {idx + 1}
                    </span>
                    <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {stop?.stop_name || st.stop_id}
                    </span>
                  </div>
                  <span className="font-mono-num text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {formatSecToHhMm(st.departure_sec)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={firstStop ? [firstStop.stop_lat, firstStop.stop_lon] : [26.48, 80.3]}
            zoom={12}
            heightClass="h-[460px]"
            dataset={dataset}
            routes={[localRoute]}
            stops={routeStops}
            liveVehicles={routeLiveVehicles}
            selectedRouteId={localRoute.route_id}
          />
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { LocateFixed } from 'lucide-react';
import { IndiaBusMap } from '../components/IndiaBusMap';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  fetchBackendNearbyStops,
  type CatalogResponse,
  type NearbyStopApiItem,
} from '../services/transitApi';
import { haversineMeters } from '../utils/gtfs';
import type { CityRecord, GtfsDataset, GtfsStop, UserLocation } from '../types';

export function NearbyStopsPage({
  cities,
  dataset,
  catalog,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
}) {
  useDocumentTitle('Nearby Stops');
  const [selectedPresetCity, setSelectedPresetCity] = useState<string>('kanpur');
  const [userLoc, setUserLoc] = useState<UserLocation>({
    lat: 26.4539,
    lng: 80.351,
    label: 'Kanpur Central',
  });
  const [radiusMeters, setRadiusMeters] = useState<number>(2000);
  const [geoStatus, setGeoStatus] = useState<string>('');
  const [backendFeedId, setBackendFeedId] = useState<string>('');
  const [backendStops, setBackendStops] = useState<NearbyStopApiItem[]>([]);

  const syncedFeeds = catalog?.syncedFeeds || [];

  useEffect(() => {
    if (!backendFeedId) {
      setBackendStops([]);
      return;
    }
    let cancelled = false;
    fetchBackendNearbyStops(backendFeedId, userLoc.lat, userLoc.lng, radiusMeters)
      .then((res) => {
        if (!cancelled) setBackendStops(res.stops);
      })
      .catch(() => {
        if (!cancelled) setBackendStops([]);
      });
    return () => {
      cancelled = true;
    };
  }, [backendFeedId, userLoc.lat, userLoc.lng, radiusMeters]);

  const handleRequestGeolocation = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Geolocation is not supported by your browser.');
      return;
    }
    setGeoStatus('Requesting location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSelectedPresetCity('');
        setUserLoc({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: 'Your Live Browser Location',
        });
        setGeoStatus('Location updated.');
      },
      (err) => {
        if (err.code === 1) setGeoStatus('Location permission denied. Select a city center preset.');
        else if (err.code === 2) setGeoStatus('Location unavailable from device sensors.');
        else if (err.code === 3) setGeoStatus('Location request timed out. Try again.');
        else setGeoStatus('Unable to retrieve location.');
      },
      { timeout: 10000 }
    );
  };

  const allLocalSortedStops = useMemo(
    () =>
      dataset.stops
        .map((s) => ({
          ...s,
          distanceMeters: Math.round(haversineMeters(userLoc.lat, userLoc.lng, s.stop_lat, s.stop_lon)),
        }))
        .sort((a, b) => a.distanceMeters - b.distanceMeters),
    [dataset.stops, userLoc]
  );

  const localNearby = useMemo(
    () => allLocalSortedStops.filter((s) => s.distanceMeters <= radiusMeters),
    [allLocalSortedStops, radiusMeters]
  );

  const mapStops: GtfsStop[] = backendFeedId
    ? backendStops.map((s) => ({
        stop_id: s.stop_id,
        stop_name: s.stop_name,
        stop_lat: s.stop_lat,
        stop_lon: s.stop_lon,
        cityId: backendFeedId,
      }))
    : localNearby;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
          Nearby Bus Stops
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Discover stops within walking distance using GPS or city center presets.
        </p>
      </div>

      <div className="surface-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRequestGeolocation}
            className="ui-btn-primary px-4 py-2 text-xs flex items-center gap-2"
          >
            <LocateFixed className="w-4 h-4" />
            <span>Use My Location</span>
          </button>

          <select
            aria-label="Select city center preset"
            value={selectedPresetCity}
            onChange={(e) => {
              const cid = e.target.value;
              setSelectedPresetCity(cid);
              const c = cities.find((x) => x.id === cid);
              if (c) {
                setUserLoc({ lat: c.center[0], lng: c.center[1], label: `${c.name} Center` });
                setGeoStatus('');
              }
            }}
            className="ui-input px-3.5 py-2 text-xs font-semibold cursor-pointer"
          >
            {selectedPresetCity === '' && <option value="">Using Browser GPS</option>}
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                Center: {c.name}
              </option>
            ))}
          </select>

          {syncedFeeds.length > 0 && (
            <select
              aria-label="Search stops from synced backend feed"
              value={backendFeedId}
              onChange={(e) => setBackendFeedId(e.target.value)}
              className="ui-input px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              <option value="">Source: Local Browser Dataset</option>
              {syncedFeeds.map((f) => (
                <option key={f.feedId} value={f.feedId}>
                  Backend: {f.name}
                </option>
              ))}
            </select>
          )}

          {geoStatus && <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>{geoStatus}</span>}
        </div>

        <div role="group" aria-label="Search radius" className="surface-muted p-1 inline-flex items-center gap-1 self-start">
          {[500, 1000, 2000, 5000].map((r) => (
            <button
              type="button"
              key={r}
              aria-pressed={radiusMeters === r}
              onClick={() => setRadiusMeters(r)}
              className={`px-3 py-1 text-xs font-mono-num font-bold border-none cursor-pointer rounded-lg ${
                radiusMeters === r ? 'ui-tab-active' : 'bg-transparent'
              }`}
              style={radiusMeters === r ? undefined : { color: 'var(--text-secondary)' }}
            >
              {r < 1000 ? `${r}m` : `${r / 1000}km`}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3 max-h-[520px] overflow-y-auto pr-1">
          <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            {mapStops.length} Stop{mapStops.length === 1 ? '' : 's'} within{' '}
            {radiusMeters < 1000 ? `${radiusMeters}m` : `${radiusMeters / 1000}km`}
          </div>

          {mapStops.length === 0 ? (
            <div className="surface-card p-6 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
              No loaded stops found within this radius of {userLoc.label}. Sync a city feed in Admin for full coverage.
            </div>
          ) : backendFeedId ? (
            backendStops.map((st) => (
              <div key={st.stop_id} className="surface-card p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>{st.stop_name}</div>
                  <span
                    className="surface-muted px-2 py-0.5 font-mono-num text-xs font-bold shrink-0"
                    style={{ color: 'var(--accent)' }}
                  >
                    {st.distanceMeters < 1000 ? `${st.distanceMeters} m` : `${(st.distanceMeters / 1000).toFixed(2)} km`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {st.routes.map((rt) => (
                    <Link
                      key={rt.route_id}
                      to={`/routes/${encodeURIComponent(backendFeedId)}/${encodeURIComponent(rt.route_id)}`}
                      className="ui-btn px-2 py-0.5 text-[11px] font-mono-num font-bold no-underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      {rt.route_short_name}
                    </Link>
                  ))}
                </div>
              </div>
            ))
          ) : (
            localNearby.map((st) => {
              const servingTripIds = new Set(
                dataset.stopTimes.filter((x) => x.stop_id === st.stop_id).map((x) => x.trip_id)
              );
              const servingRouteIds = new Set(
                dataset.trips.filter((t) => servingTripIds.has(t.trip_id)).map((t) => t.route_id)
              );
              const servingRoutes = dataset.routes.filter((r) => servingRouteIds.has(r.route_id));

              return (
                <div key={st.stop_id} className="surface-card p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>{st.stop_name}</div>
                    <span
                      className="surface-muted px-2 py-0.5 font-mono-num text-xs font-bold shrink-0"
                      style={{ color: 'var(--accent)' }}
                    >
                      {st.distanceMeters < 1000 ? `${st.distanceMeters} m` : `${(st.distanceMeters / 1000).toFixed(2)} km`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {servingRoutes.map((rt) => (
                      <Link
                        key={rt.route_id}
                        to={`/routes/local/${encodeURIComponent(rt.route_id)}`}
                        className="ui-btn px-2 py-0.5 text-[11px] font-mono-num font-bold no-underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        {rt.route_short_name}
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={[userLoc.lat, userLoc.lng]}
            zoom={radiusMeters <= 1000 ? 14 : 13}
            heightClass="h-[520px]"
            dataset={dataset}
            stops={mapStops}
            userLocation={userLoc}
            radiusMeters={radiusMeters}
            showRoutes={false}
            showLiveVehicles={false}
          />
        </div>
      </div>
    </div>
  );
}

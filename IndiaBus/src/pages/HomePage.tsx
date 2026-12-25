import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeftRight, Calendar, MapPin, Radio, Search } from 'lucide-react';
import { IndiaBusMap } from '../components/IndiaBusMap';
import { CITY_CENTERS } from '../components/LiveMapPage';
import { todayInIst } from '../components/BusSearch';
import { StatusBadge, TrackingStatusPill } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { LiveFeedHealthSummary } from '../services/transitApi';
import type {
  CityRecord,
  GtfsDataset,
  LatLngTuple,
  LiveVehicleObservation,
} from '../types';

export interface HomePageStats {
  supportedCities: number;
  liveFeeds: number;
  operators: number;
  routesCount: number;
  stopsCount: number;
  liveVehicles: number;
  delayedVehicles: number;
  homeSampleVehicles: number;
}

export function HomePage({
  stats,
  cities,
  dataset,
  defaultLiveFeed,
  liveVehicles,
  liveStatuses,
  backendError,
}: {
  stats: HomePageStats;
  cities: CityRecord[];
  dataset: GtfsDataset;
  defaultLiveFeed: string;
  liveVehicles: LiveVehicleObservation[];
  liveStatuses: LiveFeedHealthSummary[];
  backendError: string | null;
}) {
  useDocumentTitle('');
  const navigate = useNavigate();
  const minDate = todayInIst();
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [date, setDate] = useState<string>(minDate);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const src = from.trim();
    const dst = to.trim();
    if (src.length < 2 || dst.length < 2) {
      setError('Enter both departure and destination cities (at least 2 characters each).');
      return;
    }
    if (src.toLowerCase() === dst.toLowerCase()) {
      setError('Departure and destination cities must be different.');
      return;
    }
    setError(null);
    const params = new URLSearchParams({ from: src, to: dst, date: date || minDate });
    navigate(`/search?${params.toString()}`);
  };

  const featuredLiveFeeds = liveStatuses.filter((f) => f.ok && (f.vehicles || 0) > 0).slice(0, 6);
  const previewCenter: LatLngTuple =
    liveVehicles.length > 0
      ? CITY_CENTERS[defaultLiveFeed]?.center || [liveVehicles[0].lat, liveVehicles[0].lng]
      : [26.49, 80.3];

  const firstLocalRouteId = dataset.routes[0]?.route_id || 'demo-k101';

  return (
    <div className="space-y-10">
      <section className="space-y-6">
        <div className="max-w-3xl space-y-3">
          <h1 className="text-3xl sm:text-4xl font-bold leading-tight" style={{ color: 'var(--text-primary)' }}>
            Track public buses and check timetables across India
          </h1>
          <p className="text-base leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            View live GTFS-Realtime positions where operators publish them, browse schedules across{' '}
            {stats.supportedCities} bus feeds, and search intercity routes between Indian cities.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link to="/live-map" className="ui-btn-primary px-4 py-2 text-sm no-underline">
              Open live map
            </Link>
            <Link to="/cities" className="ui-btn px-4 py-2 text-sm font-medium no-underline">
              Browse {stats.supportedCities} feeds
            </Link>
          </div>
        </div>

        {/* All India Bus Search */}
        <form onSubmit={handleSubmit} className="surface-card p-4 sm:p-5 space-y-3">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr_auto_auto] gap-3 items-end">
            <div>
              <label
                htmlFor="hero-from"
                className="block text-xs font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                From
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--success)' }} aria-hidden="true" />
                <input
                  id="hero-from"
                  type="text"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setError(null);
                  }}
                  placeholder="e.g. Kanpur"
                  className="ui-input w-full pl-9 pr-3 py-2 text-sm"
                  required
                />
              </div>
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                aria-label="Swap origin and destination"
                onClick={() => {
                  setFrom(to);
                  setTo(from);
                }}
                className="w-9 h-9 ui-btn-icon flex items-center justify-center"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label
                htmlFor="hero-to"
                className="block text-xs font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                To
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--accent)' }} aria-hidden="true" />
                <input
                  id="hero-to"
                  type="text"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setError(null);
                  }}
                  placeholder="e.g. Delhi"
                  className="ui-input w-full pl-9 pr-3 py-2 text-sm"
                  required
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="hero-date"
                className="block text-xs font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Date
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
                <input
                  id="hero-date"
                  type="date"
                  value={date}
                  min={minDate}
                  onChange={(e) => setDate(e.target.value)}
                  className="ui-input w-full pl-9 pr-3 py-2 text-sm"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              className="ui-btn-primary w-full lg:w-auto px-5 py-2 text-sm inline-flex items-center justify-center gap-1.5"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>Search buses</span>
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Intercity search data sourced from abhibus.com.
          </p>
        </form>

        {/* Compact passenger-useful summary strip */}
        <div
          className="flex flex-wrap gap-x-8 gap-y-3 py-4 border-y text-sm"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <div>
            <span className="font-mono-num font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
              {stats.supportedCities}
            </span>
            <span className="ml-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
              bus feeds indexed
            </span>
          </div>
          <div>
            <span className="font-mono-num font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
              {stats.liveFeeds}
            </span>
            <span className="ml-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
              networks with live GPS feeds
            </span>
          </div>
          <div>
            <span className="font-mono-num font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
              {stats.liveVehicles.toLocaleString()}
            </span>
            <span className="ml-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {backendError
                ? 'live buses (backend offline)'
                : stats.delayedVehicles > 0
                ? `live buses (${stats.delayedVehicles.toLocaleString()} delayed)`
                : 'live buses reporting now'}
            </span>
          </div>
        </div>
      </section>

      {/* Map preview */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
              {liveVehicles.length > 0
                ? `Map preview: ${defaultLiveFeed.toUpperCase()} (${liveVehicles.length} buses)`
                : 'Map preview'}
            </h2>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {liveVehicles.length > 0
                ? 'Live GTFS-Realtime coordinates from the backend.'
                : 'Showing the built-in Kanpur demo corridor while the live backend is offline.'}
            </p>
          </div>
          <Link to="/live-map" className="text-sm font-semibold underline self-start sm:self-auto" style={{ color: 'var(--accent)' }}>
            Open full live map
          </Link>
        </div>

        <IndiaBusMap
          center={previewCenter}
          zoom={11}
          heightClass="h-[420px]"
          dataset={dataset}
          routes={liveVehicles.length > 0 ? [] : dataset.routes}
          stops={liveVehicles.length > 0 ? [] : dataset.stops}
          liveVehicles={liveVehicles}
          onSelectVehicle={() => navigate('/live-map')}
        />
      </section>

      {/* Live / featured networks card grid (no nested cards) */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
          {featuredLiveFeeds.length > 0 && (
            <Radio className="w-5 h-5 shrink-0" style={{ color: 'var(--success)' }} aria-hidden="true" />
          )}
          <span>{featuredLiveFeeds.length > 0 ? 'Networks reporting right now' : 'Available feeds'}</span>
        </h2>

        {featuredLiveFeeds.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {featuredLiveFeeds.map((feed) => (
              <article
                key={feed.id}
                className="surface-card surface-card-hover p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {feed.name}
                      </h3>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {feed.state}
                      </p>
                    </div>
                    <TrackingStatusPill
                      status={feed.trackingStatus}
                      freshnessSec={feed.newestFixAgeSec ?? undefined}
                    />
                  </div>
                </div>

                <div
                  className="flex items-center justify-between gap-3 pt-3 border-t text-xs"
                  style={{ borderColor: 'var(--border-color)' }}
                >
                  <div className="font-mono-num flex flex-wrap gap-x-3 gap-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                    <span>
                      <strong style={{ color: 'var(--text-primary)' }}>
                        {feed.vehicles?.toLocaleString() ?? 0}
                      </strong>{' '}
                      buses
                    </span>
                    <span>{feed.tripUpdates?.toLocaleString() ?? 0} trip updates</span>
                  </div>
                  <Link
                    to={`/live-map?city=${encodeURIComponent(feed.id)}`}
                    className="font-semibold underline whitespace-nowrap shrink-0"
                    style={{ color: 'var(--accent)' }}
                  >
                    Track live
                  </Link>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {cities.slice(0, 3).map((city) => (
              <article
                key={city.id}
                className="surface-card surface-card-hover p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {city.name}
                      </h3>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {city.state}
                      </p>
                    </div>
                    <StatusBadge status={city.status} verification={city.verificationStatus} />
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {city.operator}
                  </p>
                </div>

                <div
                  className="flex items-center justify-end pt-3 border-t text-xs"
                  style={{ borderColor: 'var(--border-color)' }}
                >
                  <Link
                    to={`/live-map?city=${encodeURIComponent(city.id)}`}
                    className="font-semibold underline whitespace-nowrap shrink-0"
                    style={{ color: 'var(--accent)' }}
                  >
                    Open map
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Data note with divider instead of nested card */}
      <section className="pt-4 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: 'var(--border-color)' }}>
        <p className="text-xs sm:text-sm max-w-2xl" style={{ color: 'var(--text-secondary)' }}>
          Built-in offline data is labeled <strong style={{ color: 'var(--text-primary)' }}>DEMO</strong>.
          Live bus markers come strictly from GTFS-Realtime feeds with timestamps, and scheduled routes
          are never shown as live GPS.
        </p>
        <Link
          to={`/routes/local/${encodeURIComponent(firstLocalRouteId)}`}
          className="text-xs font-semibold underline shrink-0"
          style={{ color: 'var(--accent)' }}
        >
          View sample timetable
        </Link>
      </section>
    </div>
  );
}

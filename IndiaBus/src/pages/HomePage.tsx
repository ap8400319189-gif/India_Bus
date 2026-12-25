import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  ChevronRight,
  MapPin,
  Navigation,
  Radio,
  Search,
  ShieldCheck,
} from 'lucide-react';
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
    <div className="space-y-8">
      <section className="surface-card p-6 sm:p-10">
        <div className="max-w-3xl">
          <div
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-bold mb-4"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>OPEN INDIAN TRANSIT PLATFORM • GTFS-RT &amp; RAPTOR ROUTING</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.1]" style={{ color: 'var(--text-primary)' }}>
            India&apos;s Public Buses.{' '}
            <span style={{ color: 'var(--accent)' }}>All on One Map.</span>
          </h1>
          <p className="text-base sm:text-lg mt-4 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Track verified GTFS-Realtime bus locations across major Indian transit agencies, browse
            static schedules across 75+ bus networks, and plan multi-transfer trips with zero fake GPS markers.
          </p>
          <div className="flex flex-wrap gap-3 mt-6">
            <Link
              to="/live-map"
              className="ui-btn-primary px-5 py-2.5 text-sm inline-flex items-center gap-2 no-underline"
            >
              <Radio className="w-4 h-4" />
              <span>Open Live Bus Map</span>
            </Link>
            <Link
              to="/cities"
              className="ui-btn px-5 py-2.5 text-sm font-semibold inline-flex items-center gap-2 no-underline"
            >
              <span>Browse {stats.supportedCities} Feeds</span>
              <ChevronRight className="w-4 h-4" />
            </Link>
          </div>
        </div>

        {/* Hero All India Bus Search */}
        <form onSubmit={handleSubmit} className="mt-8 surface-muted p-4">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr_auto_auto] gap-3 items-end">
            <div>
              <label
                htmlFor="hero-from"
                className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                From
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--accent)' }} />
                <input
                  id="hero-from"
                  type="text"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setError(null);
                  }}
                  placeholder="e.g. Kanpur"
                  className="ui-input w-full pl-9 pr-3 py-2.5 text-sm font-medium"
                  required
                />
              </div>
            </div>

            <div className="flex justify-center pb-0.5">
              <button
                type="button"
                aria-label="Swap origin and destination"
                onClick={() => {
                  setFrom(to);
                  setTo(from);
                }}
                className="w-10 h-10 ui-btn-icon flex items-center justify-center"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label
                htmlFor="hero-to"
                className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                To
              </label>
              <div className="relative">
                <Navigation className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--success)' }} />
                <input
                  id="hero-to"
                  type="text"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setError(null);
                  }}
                  placeholder="e.g. Delhi"
                  className="ui-input w-full pl-9 pr-3 py-2.5 text-sm font-medium"
                  required
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="hero-date"
                className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Date
              </label>
              <input
                id="hero-date"
                type="date"
                value={date}
                min={minDate}
                onChange={(e) => setDate(e.target.value)}
                className="ui-input w-full px-3 py-2.5 text-sm font-medium"
                required
              />
            </div>

            <button
              type="submit"
              className="ui-btn-primary w-full lg:w-auto px-6 py-2.5 text-sm flex items-center justify-center gap-2"
            >
              <Search className="w-4 h-4" />
              <span>Search Buses</span>
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs font-semibold mt-2.5 ml-1" style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}
          <p className="text-[11px] mt-2 ml-1" style={{ color: 'var(--text-secondary)' }}>
            All India intercity search powered by AbhiBus.
          </p>
        </form>
      </section>

      {/* Dynamic KPI Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {[
          { label: 'Bus Feeds Indexed', value: stats.supportedCities, color: 'var(--accent)', note: 'via India_GTFS' },
          { label: 'Live GTFS-RT Networks', value: stats.liveFeeds, color: 'var(--success)', note: 'Real protobuf feeds' },
          { label: 'Transit Agencies', value: stats.operators, color: 'var(--text-primary)' },
          { label: 'Local Routes Loaded', value: stats.routesCount, color: 'var(--accent)', note: `${stats.stopsCount} stops` },
          {
            label: 'Active Live Buses',
            value: stats.liveVehicles.toLocaleString(),
            color: stats.liveVehicles > 0 ? 'var(--success)' : 'var(--text-secondary)',
            note: backendError
              ? 'Backend offline'
              : stats.liveVehicles > 0
              ? stats.delayedVehicles > 0
                ? `+${stats.delayedVehicles.toLocaleString()} delayed/stale`
                : 'Fresh LIVE feeds only'
              : 'Checking feeds…',
          },
        ].map((item) => (
          <div key={item.label} className="surface-card p-5 flex flex-col justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>{item.label}</span>
            <div className="font-mono-num text-3xl font-bold mt-2" style={{ color: item.color }}>
              {item.value}
            </div>
            {item.note && (
              <span className="text-[11px] mt-1 font-medium" style={{ color: 'var(--text-secondary)' }}>
                {item.note}
              </span>
            )}
          </div>
        ))}
      </section>

      {/* Live Map Preview */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
              {liveVehicles.length > 0
                ? `Live Preview: ${defaultLiveFeed.toUpperCase()} (${liveVehicles.length} Buses)`
                : 'Interactive Corridor Map Preview'}
            </h2>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {liveVehicles.length > 0
                ? 'Showing genuine GTFS-Realtime coordinates from the backend. Click Open Live Map for search & route inspection.'
                : 'Showing loaded Kanpur DEMO corridor. Start the backend server to stream real live bus positions.'}
            </p>
          </div>
          <Link
            to="/live-map"
            className="ui-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 self-start sm:self-auto no-underline"
          >
            <span>Open Full Live Map</span>
            <ChevronRight className="w-4 h-4" />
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

      {/* Featured Live Transit Networks */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
          {featuredLiveFeeds.length > 0 ? 'Live Right Now Across India' : 'Featured Transit Networks'}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {featuredLiveFeeds.length > 0
            ? featuredLiveFeeds.map((feed) => (
                <div key={feed.id} className="surface-card p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                          {feed.name}
                        </h3>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{feed.state}</p>
                      </div>
                      <TrackingStatusPill
                        status={feed.trackingStatus}
                        freshnessSec={feed.newestFixAgeSec ?? undefined}
                      />
                    </div>
                    <div className="text-xs font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                      <strong style={{ color: 'var(--text-primary)' }}>{feed.vehicles?.toLocaleString() ?? 0}</strong>{' '}
                      tracked vehicles • {feed.tripUpdates?.toLocaleString() ?? 0} trip updates
                    </div>
                  </div>
                  <Link
                    to={`/live-map?city=${encodeURIComponent(feed.id)}`}
                    className="ui-btn-primary px-3.5 py-2 text-xs self-end no-underline"
                  >
                    Track Live →
                  </Link>
                </div>
              ))
            : cities.slice(0, 3).map((city) => (
                <div key={city.id} className="surface-card p-5 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                          {city.name}
                        </h3>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{city.state}</p>
                      </div>
                      <StatusBadge status={city.status} verification={city.verificationStatus} />
                    </div>
                    <p className="text-xs font-semibold mt-3" style={{ color: 'var(--text-primary)' }}>{city.operator}</p>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{city.dataFreshness}</p>
                  </div>
                  <Link
                    to={`/live-map?city=${encodeURIComponent(city.id)}`}
                    className="ui-btn px-3.5 py-2 text-xs font-bold self-end no-underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Open Map
                  </Link>
                </div>
              ))}
        </div>
      </section>

      {/* Data honesty callout */}
      <section className="surface-card p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-6 h-6 shrink-0 mt-0.5" style={{ color: 'var(--success)' }} />
          <div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Data Honesty &amp; Provenance Guarantee
            </h2>
            <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              Offline built-in data is explicitly labeled <strong>DEMO</strong>. Live positions are
              strictly decoded from real GTFS-Realtime feeds with freshness timestamps — scheduled
              routes are never faked as live GPS.
            </p>
          </div>
        </div>
        <Link
          to={`/routes/local/${encodeURIComponent(firstLocalRouteId)}`}
          className="ui-btn px-4 py-2 text-xs font-bold shrink-0 no-underline"
          style={{ color: 'var(--accent)' }}
        >
          Inspect Timetable →
        </Link>
      </section>
    </div>
  );
}

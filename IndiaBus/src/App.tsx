import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  Bus,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Footprints,
  LocateFixed,
  Lock,
  MapPin,
  Menu,
  Moon,
  Navigation,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useTheme } from './context/ThemeContext';
import { IndiaBusMap } from './components/IndiaBusMap';
import { CITY_CENTERS, LiveMapPage } from './components/LiveMapPage';
import { BusSearch, todayInIst, type BusSearchPreset } from './components/BusSearch';
import { StatusBadge, TrackingStatusPill, formatFreshness } from './components/StatusBadge';
import { StopAutocomplete } from './components/StopAutocomplete';
import { INITIAL_CITIES, INITIAL_DEMO_DATASET } from './data/initialData';
import {
  API_BASE,
  fetchBackendHealth,
  fetchBackendNearbyStops,
  fetchBackendRouteDetail,
  fetchBusCatalog,
  fetchLiveBuses,
  fetchLiveFeedStatuses,
  searchBackendRoutes,
  syncCityBusFeed,
  type BackendHealth,
  type CatalogResponse,
  type LiveFeedHealthSummary,
  type NearbyStopApiItem,
  type RouteDetailResponse,
} from './services/transitApi';
import {
  DATA_STATUS,
  type CityRecord,
  type GtfsDataset,
  type GtfsImportPreview,
  type GtfsRoute,
  type GtfsStop,
  type ImportLogEntry,
  type LatLngTuple,
  type LiveMapFocus,
  type LiveVehicleObservation,
  type NavTabId,
  type PlanPreset,
  type TrackerTarget,
  type UserLocation,
} from './types';
import {
  extractGtfsZip,
  formatSecToHhMm,
  haversineMeters,
  mergeCityDataset,
  parseAndValidateGtfs,
  planRaptorJourneys,
  sanitizeHttpUrl,
} from './utils/gtfs';

let logSeq = 1;
function makeLogId(): string {
  logSeq += 1;
  return `log-${Date.now()}-${logSeq}`;
}

export default function App() {
  const { isDark, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTabId>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [cities, setCities] = useState<CityRecord[]>(INITIAL_CITIES);
  const [dataset, setDataset] = useState<GtfsDataset>(INITIAL_DEMO_DATASET);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [liveStatuses, setLiveStatuses] = useState<LiveFeedHealthSummary[]>([]);
  const [homeLiveVehicles, setHomeLiveVehicles] = useState<LiveVehicleObservation[]>([]);
  // Strictly in-memory session key — never saved to localStorage or embedded in builds
  const [sessionAdminKey, setSessionAdminKey] = useState<string>('');

  const defaultLiveFeed =
    import.meta.env.VITE_DEFAULT_FEED_ID || import.meta.env.VITE_DELHI_FEED_ID || 'delhi';

  const [importLogs, setImportLogs] = useState<ImportLogEntry[]>([
    {
      id: makeLogId(),
      time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      source: 'IndiaBus Startup',
      status: 'SUCCESS',
      message: 'Loaded built-in DEMO Kanpur fixture (5 stops, 2 routes). Checking backend for live GTFS-RT feeds…',
    },
  ]);

  const [trackerTarget, setTrackerTarget] = useState<TrackerTarget>({ routeId: 'demo-k101' });
  const [planPreset] = useState<PlanPreset>({ fromId: 'knp-central', toId: 'knp-iit' });
  const [busSearchPreset, setBusSearchPreset] = useState<BusSearchPreset | null>(null);
  const defaultFocus = CITY_CENTERS[defaultLiveFeed] || { center: [22.5937, 78.9629] as LatLngTuple, zoom: 5 };
  const [liveMapFocus, setLiveMapFocus] = useState<LiveMapFocus>({
    center: defaultFocus.center,
    zoom: defaultFocus.zoom,
    cityId: defaultLiveFeed,
  });

  const refreshBackendOverview = useCallback(async () => {
    try {
      const [health, cat] = await Promise.all([fetchBackendHealth(), fetchBusCatalog()]);
      setBackendHealth(health);
      setCatalog(cat);
      setBackendError(null);
      fetchLiveFeedStatuses()
        .then((res) => setLiveStatuses(res.feeds || []))
        .catch(() => {
          // Non-fatal status overview fetch
        });
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : 'Backend unreachable');
    }
  }, []);

  useEffect(() => {
    void refreshBackendOverview();
  }, [refreshBackendOverview]);

  // Poll default live feed for Home page KPIs & map preview (honest real coordinates only)
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetchLiveBuses(defaultLiveFeed);
        if (cancelled) return;
        const feedTsMs = (res.feedTimestamp || Math.floor(Date.now() / 1000)) * 1000;
        setHomeLiveVehicles(
          res.mode === 'live'
            ? res.vehicles.map((v) => ({
                ...v,
                routeNumber: v.routeShortName || v.routeId,
                feedTimestamp: feedTsMs,
              }))
            : []
        );
      } catch {
        if (!cancelled) setHomeLiveVehicles([]);
      }
    };
    void poll();
    const id = window.setInterval(() => {
      void poll();
    }, 20000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [defaultLiveFeed]);

  const stats = useMemo(() => {
    const liveFeedCount = catalog
      ? catalog.coveredBusFeeds.filter((f) => f.hasLiveFeed).length
      : cities.filter((c) => c.hasLiveFeed).length;
    const staticFeedCount = catalog ? catalog.coveredBusFeeds.length : cities.length;
    const activeLiveFeedVehiclesTotal = liveStatuses
      .filter((f) => f.trackingStatus === 'LIVE')
      .reduce((sum, f) => sum + (f.vehicles || 0), 0);
    const delayedFeedVehiclesTotal = liveStatuses
      .filter((f) => f.trackingStatus === 'DELAYED')
      .reduce((sum, f) => sum + (f.vehicles || 0), 0);
    const homeLiveCount = homeLiveVehicles.filter((v) => v.trackingStatus === 'LIVE').length;
    return {
      supportedCities: staticFeedCount,
      liveFeeds: liveFeedCount,
      operators: new Set(
        catalog
          ? catalog.coveredBusFeeds.flatMap((f) => (f.agencies.length ? f.agencies : [f.name]))
          : cities.map((c) => c.operator)
      ).size,
      routesCount: dataset.routes.length,
      stopsCount: dataset.stops.length,
      liveVehicles: activeLiveFeedVehiclesTotal > 0 ? activeLiveFeedVehiclesTotal : homeLiveCount,
      delayedVehicles: delayedFeedVehiclesTotal,
      homeSampleVehicles: homeLiveVehicles.length,
    };
  }, [catalog, cities, dataset, liveStatuses, homeLiveVehicles]);

  const openTracker = useCallback((routeId: string, feedId?: string) => {
    setTrackerTarget({ routeId, feedId });
    setActiveTab('tracker');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openCityOnMap = useCallback((cityId: string, center?: LatLngTuple, zoom?: number) => {
    const preset = CITY_CENTERS[cityId];
    setLiveMapFocus({
      center: center || preset?.center || [22.5937, 78.9629],
      zoom: zoom || preset?.zoom || 5,
      cityId,
    });
    setActiveTab('live');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleHeroSearch = useCallback((from: string, to: string, date: string) => {
    setBusSearchPreset({ from, to, date, seq: Date.now() });
    setActiveTab('search');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navItems: { id: NavTabId; label: string }[] = [
    { id: 'home', label: 'Home' },
    { id: 'live', label: 'Live Map' },
    { id: 'search', label: 'All India' },
    { id: 'plan', label: 'Plan Journey' },
    { id: 'routes', label: 'Bus Routes' },
    { id: 'nearby', label: 'Nearby Stops' },
    { id: 'cities', label: 'Cities' },
    { id: 'about', label: 'About' },
  ];

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-main)', color: 'var(--text-primary)' }}>
      {/* Header / Navbar */}
      <header
        className="sticky top-0 z-50 border-b backdrop-blur-md"
        style={{
          backgroundColor: isDark ? 'rgba(17, 24, 39, 0.9)' : 'rgba(255, 255, 255, 0.9)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-2.5 text-left bg-transparent border-none cursor-pointer group shrink-0"
          >
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-white transition-transform group-hover:scale-105"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Bus className="w-5 h-5" />
            </div>
            <div>
              <div className="text-lg font-extrabold tracking-tight leading-none" style={{ color: 'var(--text-primary)' }}>
                India<span style={{ color: 'var(--accent)' }}>Bus</span>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-widest mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Live Transit Network
              </div>
            </div>
          </button>

          <nav className="hidden lg:flex items-center gap-1" aria-label="Main navigation">
            {navItems.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                aria-current={activeTab === item.id ? 'page' : undefined}
                className={`px-3 py-1.5 text-sm font-semibold border-none cursor-pointer transition-colors ${
                  activeTab === item.id ? 'ui-tab-active' : 'bg-transparent rounded-lg hover:bg-black/5 dark:hover:bg-white/5'
                }`}
                style={activeTab === item.id ? undefined : { color: 'var(--text-secondary)' }}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {/* Theme Toggle: Sun in dark mode, Moon in light mode */}
            <button
              type="button"
              id="theme-toggle-btn"
              onClick={toggleTheme}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={isDark}
              className="w-9 h-9 ui-btn-icon flex items-center justify-center"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              title="Admin & GTFS Data Pipeline"
              aria-label="Admin & GTFS Data Pipeline"
              className={`w-9 h-9 flex items-center justify-center ${
                activeTab === 'admin' ? 'ui-tab-active rounded-full border-none cursor-pointer' : 'ui-btn-icon'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden w-9 h-9 ui-btn-icon flex items-center justify-center"
              aria-label="Toggle Menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="lg:hidden border-t px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-2"
            style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)' }}
          >
            {navItems.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`px-3 py-2 text-xs font-semibold text-center border-none cursor-pointer ${
                  activeTab === item.id ? 'ui-tab-active' : 'ui-btn'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === 'home' && (
          <HomePage
            stats={stats}
            cities={cities}
            dataset={dataset}
            defaultLiveFeed={defaultLiveFeed}
            liveVehicles={homeLiveVehicles}
            liveStatuses={liveStatuses}
            backendError={backendError}
            onSearchJourney={handleHeroSearch}
            onOpenCityMap={openCityOnMap}
            onOpenTracker={openTracker}
            onNavigate={setActiveTab}
          />
        )}
        {activeTab === 'live' && (
          <LiveMapPage
            cities={cities}
            dataset={dataset}
            catalog={catalog}
            liveStatuses={liveStatuses}
            backendError={backendError}
            initialFocus={liveMapFocus}
            sessionAdminKey={sessionAdminKey}
            onOpenAdmin={() => setActiveTab('admin')}
            onInspectBackendRoute={(feedId, routeId) => openTracker(routeId, feedId)}
            onFeedSynced={() => void refreshBackendOverview()}
          />
        )}
        {activeTab === 'search' && <BusSearch preset={busSearchPreset} />}
        {activeTab === 'plan' && (
          <PlanJourneyPage
            dataset={dataset}
            preset={planPreset}
            onOpenTracker={(routeId) => openTracker(routeId)}
          />
        )}
        {activeTab === 'routes' && (
          <BusRoutesPage
            cities={cities}
            dataset={dataset}
            catalog={catalog}
            liveStatuses={liveStatuses}
            onOpenTracker={openTracker}
          />
        )}
        {activeTab === 'nearby' && (
          <NearbyStopsPage
            cities={cities}
            dataset={dataset}
            catalog={catalog}
            onOpenTracker={openTracker}
          />
        )}
        {activeTab === 'cities' && (
          <CitiesRegistryPage
            cities={cities}
            dataset={dataset}
            catalog={catalog}
            liveStatuses={liveStatuses}
            sessionAdminKey={sessionAdminKey}
            onOpenCityMap={openCityOnMap}
            onRefreshCatalog={() => void refreshBackendOverview()}
          />
        )}
        {activeTab === 'tracker' && (
          <IndividualTrackerPage
            target={trackerTarget}
            dataset={dataset}
            liveVehicles={homeLiveVehicles}
            onBack={() => setActiveTab('routes')}
          />
        )}
        {activeTab === 'about' && <AboutPage />}
        {activeTab === 'admin' && (
          <AdminDashboardPage
            cities={cities}
            setCities={setCities}
            setDataset={setDataset}
            importLogs={importLogs}
            setImportLogs={setImportLogs}
            catalog={catalog}
            liveStatuses={liveStatuses}
            backendHealth={backendHealth}
            backendError={backendError}
            sessionAdminKey={sessionAdminKey}
            setSessionAdminKey={setSessionAdminKey}
            onRefreshBackend={() => void refreshBackendOverview()}
          />
        )}
      </main>

      <footer className="border-t mt-8" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <div
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col md:flex-row items-center justify-between gap-3 text-xs"
          style={{ color: 'var(--text-secondary)' }}
        >
          <div className="flex items-center gap-2">
            <Bus className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span className="font-bold" style={{ color: 'var(--text-primary)' }}>IndiaBus</span>
            <span>•</span>
            <span>Public Transport Discovery, GTFS-RT Tracking &amp; RAPTOR Routing</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span>Map © OpenStreetMap contributors</span>
            <span>•</span>
            <span>
              Catalog &amp; live mirrors via{' '}
              <a
                href="https://github.com/reclaimchennai/India_GTFS"
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
                style={{ color: 'var(--accent)' }}
              >
                reclaim.city
              </a>
            </span>
            <span>•</span>
            <span>Zero Synthetic GPS Policy</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

/* ============================================================================
 * HOME PAGE
 * ============================================================================ */

function HomePage({
  stats,
  cities,
  dataset,
  defaultLiveFeed,
  liveVehicles,
  liveStatuses,
  backendError,
  onSearchJourney,
  onOpenCityMap,
  onOpenTracker,
  onNavigate,
}: {
  stats: {
    supportedCities: number;
    liveFeeds: number;
    operators: number;
    routesCount: number;
    stopsCount: number;
    liveVehicles: number;
    delayedVehicles: number;
    homeSampleVehicles: number;
  };
  cities: CityRecord[];
  dataset: GtfsDataset;
  defaultLiveFeed: string;
  liveVehicles: LiveVehicleObservation[];
  liveStatuses: LiveFeedHealthSummary[];
  backendError: string | null;
  onSearchJourney: (from: string, to: string, date: string) => void;
  onOpenCityMap: (cityId: string, center?: LatLngTuple, zoom?: number) => void;
  onOpenTracker: (routeId: string, feedId?: string) => void;
  onNavigate: (tab: NavTabId) => void;
}) {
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
    onSearchJourney(src, dst, date || minDate);
  };

  const featuredLiveFeeds = liveStatuses.filter((f) => f.ok && (f.vehicles || 0) > 0).slice(0, 6);
  const previewCenter: LatLngTuple =
    liveVehicles.length > 0
      ? CITY_CENTERS[defaultLiveFeed]?.center || [liveVehicles[0].lat, liveVehicles[0].lng]
      : [26.49, 80.3];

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
            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="ui-btn-primary px-5 py-2.5 text-sm inline-flex items-center gap-2"
            >
              <Radio className="w-4 h-4" />
              <span>Open Live Bus Map</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('cities')}
              className="ui-btn px-5 py-2.5 text-sm font-semibold inline-flex items-center gap-2"
            >
              <span>Browse {stats.supportedCities} Feeds</span>
              <ChevronRight className="w-4 h-4" />
            </button>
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
          <button
            type="button"
            onClick={() => onNavigate('live')}
            className="ui-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <span>Open Full Live Map</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <IndiaBusMap
          center={previewCenter}
          zoom={11}
          heightClass="h-[420px]"
          dataset={dataset}
          routes={liveVehicles.length > 0 ? [] : dataset.routes}
          stops={liveVehicles.length > 0 ? [] : dataset.stops}
          liveVehicles={liveVehicles}
          onSelectVehicle={() => onNavigate('live')}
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
                  <button
                    type="button"
                    onClick={() => onOpenCityMap(feed.id)}
                    className="ui-btn-primary px-3.5 py-2 text-xs self-end"
                  >
                    Track Live →
                  </button>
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
                  <button
                    type="button"
                    onClick={() => onOpenCityMap(city.id, city.center, city.zoom)}
                    className="ui-btn px-3.5 py-2 text-xs font-bold self-end"
                    style={{ color: 'var(--accent)' }}
                  >
                    Open Map
                  </button>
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
        <button
          type="button"
          onClick={() => onOpenTracker(dataset.routes[0]?.route_id || '')}
          className="ui-btn px-4 py-2 text-xs font-bold shrink-0"
          style={{ color: 'var(--accent)' }}
        >
          Inspect Timetable →
        </button>
      </section>
    </div>
  );
}

/* ============================================================================
 * RAPTOR JOURNEY PLANNER PAGE
 * ============================================================================ */

function PlanJourneyPage({
  dataset,
  preset,
  onOpenTracker,
}: {
  dataset: GtfsDataset;
  preset: PlanPreset;
  onOpenTracker: (routeId: string) => void;
}) {
  const [fromId, setFromId] = useState<string>(preset.fromId);
  const [toId, setToId] = useState<string>(preset.toId);
  const [travelDate, setTravelDate] = useState<string>(() => new Date().toLocaleDateString('en-CA'));
  const [departTime, setDepartTime] = useState<string>('08:50');
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);

  useEffect(() => {
    setFromId(preset.fromId);
    setToId(preset.toId);
    setSelectedJourneyId(null);
  }, [preset.fromId, preset.toId]);

  const departSec = useMemo(() => {
    const [h, m] = departTime.split(':').map(Number);
    return ((h || 0) * 60 + (m || 0)) * 60;
  }, [departTime]);

  const journeys = useMemo(
    () =>
      planRaptorJourneys({
        dataset,
        originStopId: fromId,
        destStopId: toId,
        travelDate,
        departSec,
      }),
    [dataset, fromId, toId, travelDate, departSec]
  );

  const activeJourney = useMemo(
    () => journeys.find((j) => j.id === selectedJourneyId) || journeys[0] || null,
    [journeys, selectedJourneyId]
  );

  const originStop = dataset.stops.find((s) => s.stop_id === fromId);
  const mapCenter: LatLngTuple = originStop ? [originStop.stop_lat, originStop.stop_lon] : [26.48, 80.3];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
          RAPTOR Journey Planner
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Calendar-aware, multi-transfer routing limited to loaded timetable data (local or imported GTFS only).
        </p>
      </div>

      <div className="surface-card p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          <StopAutocomplete
            id="plan-from"
            label="From (Origin Stop)"
            placeholder="Search origin stop…"
            stops={dataset.stops}
            selectedStopId={fromId}
            onSelectStop={(s) => setFromId(s?.stop_id || '')}
          />
          <div className="flex justify-center pb-0.5">
            <button
              type="button"
              aria-label="Swap origin and destination"
              onClick={() => {
                setFromId(toId);
                setToId(fromId);
              }}
              className="w-10 h-10 ui-btn-icon flex items-center justify-center"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </div>
          <StopAutocomplete
            id="plan-to"
            label="To (Destination Stop)"
            placeholder="Search destination stop…"
            stops={dataset.stops}
            selectedStopId={toId}
            onSelectStop={(s) => setToId(s?.stop_id || '')}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 surface-muted px-3 py-2">
            <Calendar className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
            <input
              aria-label="Travel date"
              type="date"
              value={travelDate}
              onChange={(e) => setTravelDate(e.target.value)}
              className="bg-transparent border-none outline-none text-xs font-mono-num"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
          <div className="flex items-center gap-2 surface-muted px-3 py-2">
            <Clock className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
            <input
              aria-label="Departure time"
              type="time"
              value={departTime}
              onChange={(e) => setDepartTime(e.target.value)}
              className="bg-transparent border-none outline-none text-xs font-mono-num"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            {journeys.length} Valid Itinerary Option{journeys.length === 1 ? '' : 's'} on {travelDate}
          </div>

          {!fromId || !toId ? (
            <div className="surface-card p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              Select both an origin and destination stop from the suggestions.
            </div>
          ) : journeys.length === 0 ? (
            <div className="surface-card p-6 text-center space-y-2">
              <AlertTriangle className="w-7 h-7 mx-auto" style={{ color: 'var(--warning)' }} />
              <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                No Scheduled Departure Found
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                No active GTFS trips connect these stops after {departTime} on {travelDate}.
              </p>
            </div>
          ) : (
            journeys.map((j) => {
              const isSelected = activeJourney?.id === j.id;
              return (
                <div
                  key={j.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedJourneyId(j.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedJourneyId(j.id);
                    }
                  }}
                  className="surface-card p-4 cursor-pointer transition-all"
                  style={isSelected ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px var(--accent-soft)' } : undefined}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-mono-num text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                      {j.departureTime} → {j.arrivalTime}
                    </div>
                    <span className="font-mono-num text-sm font-bold" style={{ color: 'var(--accent)' }}>
                      {j.totalDurationMin} min ride
                    </span>
                  </div>
                  {j.waitMin > 0 && (
                    <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      {j.waitMin} min wait after {departTime}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 mt-2.5">
                    {j.legs.map((leg, idx) =>
                      leg.type === 'BUS' ? (
                        <span
                          key={idx}
                          className="font-mono-num text-xs font-bold px-2.5 py-0.5 rounded-lg text-white"
                          style={{ backgroundColor: leg.route.route_color }}
                        >
                          {leg.route.route_short_name}
                        </span>
                      ) : (
                        <span
                          key={idx}
                          className="surface-muted px-2 py-0.5 text-[11px] font-semibold inline-flex items-center gap-1"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <Footprints className="w-3 h-3" /> {leg.distanceMeters}m
                        </span>
                      )
                    )}
                    <span className="text-xs ml-auto font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {j.transfers === 0 ? 'Direct' : `${j.transfers} Transfer${j.transfers > 1 ? 's' : ''}`}
                    </span>
                  </div>

                  <div className="mt-3 pt-3 border-t space-y-2 text-xs" style={{ borderColor: 'var(--border-color)' }}>
                    {j.legs.map((leg, idx) =>
                      leg.type === 'BUS' ? (
                        <div key={idx} className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                              Board {leg.route.route_short_name} at {leg.fromStop.stop_name} ({leg.departureTime})
                            </div>
                            <div style={{ color: 'var(--text-secondary)' }}>
                              Alight at {leg.toStop.stop_name} ({leg.arrivalTime} • {leg.durationMin} min)
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenTracker(leg.route.route_id);
                            }}
                            className="ui-btn px-2.5 py-1 text-[11px] font-bold shrink-0"
                            style={{ color: 'var(--accent)' }}
                          >
                            Timetable
                          </button>
                        </div>
                      ) : (
                        <div key={idx} className="italic" style={{ color: 'var(--text-secondary)' }}>
                          Walk {leg.distanceMeters}m ({leg.durationMin} min) to {leg.toStop.stop_name}
                        </div>
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={mapCenter}
            zoom={12}
            heightClass="h-[520px]"
            dataset={dataset}
            highlightedJourney={activeJourney}
            showRoutes={false}
            showStops={false}
            showLiveVehicles={false}
          />
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * BUS ROUTES EXPLORER (Local + Backend-Synced Feeds)
 * ============================================================================ */

function BusRoutesPage({
  cities,
  dataset,
  catalog,
  liveStatuses,
  onOpenTracker,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  liveStatuses: LiveFeedHealthSummary[];
  onOpenTracker: (routeId: string, feedId?: string) => void;
}) {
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
                  <button
                    type="button"
                    onClick={() => onOpenTracker(rt.route_id)}
                    className="ui-btn-primary w-full py-2 text-xs"
                  >
                    View Corridor &amp; Timetable
                  </button>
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
                <button
                  type="button"
                  onClick={() => onOpenTracker(rt.route_id, sourceMode)}
                  className="ui-btn-primary w-full py-2 text-xs"
                >
                  {activeCatalogFeed?.hasLiveFeed ? 'Track Live & Timetable' : 'View Stops & Timetable'}
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================================
 * NEARBY STOPS PAGE (Local + Backend-Synced Feeds)
 * ============================================================================ */

function NearbyStopsPage({
  cities,
  dataset,
  catalog,
  onOpenTracker,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  onOpenTracker: (routeId: string, feedId?: string) => void;
}) {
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
                    <button
                      type="button"
                      key={rt.route_id}
                      onClick={() => onOpenTracker(rt.route_id, backendFeedId)}
                      className="ui-btn px-2 py-0.5 text-[11px] font-mono-num font-bold"
                      style={{ color: 'var(--accent)' }}
                    >
                      {rt.route_short_name}
                    </button>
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
                      <button
                        type="button"
                        key={rt.route_id}
                        onClick={() => onOpenTracker(rt.route_id)}
                        className="ui-btn px-2 py-0.5 text-[11px] font-mono-num font-bold"
                        style={{ color: 'var(--accent)' }}
                      >
                        {rt.route_short_name}
                      </button>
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

/* ============================================================================
 * CITIES & TRANSIT DATA SOURCE REGISTRY
 * ============================================================================ */

function CitiesRegistryPage({
  cities,
  dataset,
  catalog,
  liveStatuses,
  sessionAdminKey,
  onOpenCityMap,
  onRefreshCatalog,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  liveStatuses: LiveFeedHealthSummary[];
  sessionAdminKey: string;
  onOpenCityMap: (cityId: string, center?: LatLngTuple, zoom?: number) => void;
  onRefreshCatalog: () => void;
}) {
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredFeeds.map((f) => {
            const rt = statusById.get(f.id);
            const safeUrl = f.sourceUrl ? sanitizeHttpUrl(f.sourceUrl) : null;
            const isSynced = syncedSet.has(f.id);
            return (
              <div key={f.id} className="surface-card p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {f.name}
                      </h2>
                      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{f.state}</p>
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

                  <div className="surface-muted p-3 text-xs space-y-1">
                    <div>
                      <span style={{ color: 'var(--text-secondary)' }}>Agencies: </span>
                      <strong style={{ color: 'var(--text-primary)' }}>{f.agencies.join(', ') || f.name}</strong>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-secondary)' }}>License: </span>
                      <span style={{ color: 'var(--text-primary)' }}>{f.license}</span>
                    </div>
                    <div className="font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                      {f.routesCount !== null ? `${f.routesCount.toLocaleString()} routes` : 'No static zip'}
                      {f.stopsCount !== null ? ` • ${f.stopsCount.toLocaleString()} stops` : ''}
                      {rt?.vehicles !== null && rt?.vehicles !== undefined
                        ? ` • ${rt.vehicles.toLocaleString()} ${
                            rt.trackingStatus === 'LIVE'
                              ? 'live buses'
                              : rt.trackingStatus === 'DELAYED'
                              ? 'delayed/stale buses'
                              : 'vehicles'
                          }`
                        : ''}
                    </div>
                    {f.isMixedMode && (
                      <div className="text-[11px]" style={{ color: 'var(--warning)' }}>
                        Multi-mode archive (IndiaBus filters bus routes only)
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ui-btn px-2.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1 no-underline"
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
                        className="ui-btn px-2.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                        style={{ color: isSynced ? 'var(--success)' : 'var(--accent)' }}
                      >
                        <Download className="w-3 h-3" />
                        <span>{syncingId === f.id ? 'Syncing…' : isSynced ? 'Synced' : 'Sync'}</span>
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenCityMap(f.id)}
                    className="ui-btn-primary px-3 py-1.5 text-xs"
                  >
                    Open Map
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cities.map((city) => {
            const cityRoutes = dataset.routes.filter((r) => r.cityId === city.id).length;
            const cityStops = dataset.stops.filter((s) => s.cityId === city.id).length;
            const safeSourceUrl = sanitizeHttpUrl(city.sourceUrl);
            return (
              <div key={city.id} className="surface-card p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{city.name}</h2>
                      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{city.state}</p>
                    </div>
                    <StatusBadge status={city.status} verification={city.verificationStatus} />
                  </div>
                  <div className="surface-muted p-3 text-xs space-y-1">
                    <div><span style={{ color: 'var(--text-secondary)' }}>Operator: </span><strong>{city.operator}</strong></div>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Dataset: </span>{city.datasetType}</div>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Freshness: </span>{city.dataFreshness}</div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {cityRoutes} local routes • {cityStops} local stops
                  </span>
                  <div className="flex items-center gap-2">
                    {safeSourceUrl && (
                      <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer" className="ui-btn px-2.5 py-1.5 text-xs no-underline inline-flex items-center gap-1">
                        Source <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    <button type="button" onClick={() => onOpenCityMap(city.id, city.center, city.zoom)} className="ui-btn-primary px-3 py-1.5 text-xs">
                      View Map
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * INDIVIDUAL ROUTE TRACKER (Supports Both Backend Synced Routes + Live Vehicles)
 * ============================================================================ */

function IndividualTrackerPage({
  target,
  dataset,
  liveVehicles,
  onBack,
}: {
  target: TrackerTarget;
  dataset: GtfsDataset;
  liveVehicles: LiveVehicleObservation[];
  onBack: () => void;
}) {
  const [backendDetail, setBackendDetail] = useState<RouteDetailResponse | null>(null);
  const [backendLive, setBackendLive] = useState<LiveVehicleObservation[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [err, setErr] = useState<string | null>(null);
  const [selectedTripIdx, setSelectedTripIdx] = useState<number>(0);

  const localRoute = useMemo(
    () => (!target.feedId ? dataset.routes.find((r) => r.route_id === target.routeId) || dataset.routes[0] : undefined),
    [target, dataset.routes]
  );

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
    if (!target.feedId) {
      setLoading(false);
      setErr(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr(null);
    fetchBackendRouteDetail(target.feedId, target.routeId)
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
      fetchLiveBuses(target.feedId!, undefined, { routeId: target.routeId })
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
  }, [target.feedId, target.routeId]);

  if (target.feedId) {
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
          <button type="button" onClick={onBack} className="ui-btn px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5">
            <ArrowLeft className="w-4 h-4" /> Back to Routes
          </button>
          <div className="surface-card p-8 text-center text-sm space-y-2">
            <AlertTriangle className="w-6 h-6 mx-auto" style={{ color: 'var(--warning)' }} />
            <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
              Static Route Timetable Not Synced Yet
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {err || `Sync "${target.feedId}" in Cities or Admin to view full stops, times, and shape geometry.`}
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
          <button type="button" onClick={onBack} className="ui-btn px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5">
            <ArrowLeft className="w-4 h-4" /> Back to Routes
          </button>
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

  // Local dataset route tracker (e.g., Kanpur DEMO or user-uploaded GTFS ZIP)
  if (!localRoute) return null;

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
        <button type="button" onClick={onBack} className="ui-btn px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5">
          <ArrowLeft className="w-4 h-4" /> Back to Routes
        </button>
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

/* ============================================================================
 * ABOUT PAGE
 * ============================================================================ */

function AboutPage() {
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

/* ============================================================================
 * ADMIN & GTFS DATA PIPELINE DASHBOARD
 * ============================================================================ */

function AdminDashboardPage({
  cities,
  setCities,
  setDataset,
  importLogs,
  setImportLogs,
  catalog,
  liveStatuses,
  backendHealth,
  backendError,
  sessionAdminKey,
  setSessionAdminKey,
  onRefreshBackend,
}: {
  cities: CityRecord[];
  setCities: React.Dispatch<React.SetStateAction<CityRecord[]>>;
  setDataset: React.Dispatch<React.SetStateAction<GtfsDataset>>;
  importLogs: ImportLogEntry[];
  setImportLogs: React.Dispatch<React.SetStateAction<ImportLogEntry[]>>;
  catalog: CatalogResponse | null;
  liveStatuses: LiveFeedHealthSummary[];
  backendHealth: BackendHealth | null;
  backendError: string | null;
  sessionAdminKey: string;
  setSessionAdminKey: React.Dispatch<React.SetStateAction<string>>;
  onRefreshBackend: () => void;
}) {
  const [localSandboxUnlocked, setLocalSandboxUnlocked] = useState<boolean>(false);
  const [targetCityId, setTargetCityId] = useState<string>('kanpur');
  const [preview, setPreview] = useState<GtfsImportPreview | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);

  const [backendSyncFeedId, setBackendSyncFeedId] = useState<string>('delhi');
  const [backendSyncing, setBackendSyncing] = useState<boolean>(false);
  const [backendSyncMsg, setBackendSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [newCityName, setNewCityName] = useState<string>('');
  const [newState, setNewState] = useState<string>('');
  const [newOperator, setNewOperator] = useState<string>('');
  const [newSourceUrl, setNewSourceUrl] = useState<string>('https://data.gov.in/');
  const [newLat, setNewLat] = useState<string>('');
  const [newLng, setNewLng] = useState<string>('');
  const [cityFormError, setCityFormError] = useState<string | null>(null);

  const addLog = (source: string, status: 'SUCCESS' | 'ERROR', message: string) => {
    const now = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    setImportLogs((prev) => [{ id: makeLogId(), time: now, source, status, message }, ...prev]);
  };

  const handleBackendSync = async () => {
    setBackendSyncing(true);
    setBackendSyncMsg(null);
    try {
      const res = await syncCityBusFeed(backendSyncFeedId, { adminKey: sessionAdminKey });
      const msg = `Synced "${res.name}" (${res.routesCount.toLocaleString()} routes, ${res.stopsCount.toLocaleString()} stops, ${res.tripsCount.toLocaleString()} trips).`;
      setBackendSyncMsg({ ok: true, text: msg });
      addLog('Backend Sync', 'SUCCESS', msg);
      onRefreshBackend();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backend GTFS sync failed';
      setBackendSyncMsg({ ok: false, text: msg });
      addLog('Backend Sync', 'ERROR', msg);
    } finally {
      setBackendSyncing(false);
    }
  };

  const handleZipSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setZipError(null);
    setPreview(null);
    try {
      const files = await extractGtfsZip(file);
      const city = cities.find((c) => c.id === targetCityId);
      const result = parseAndValidateGtfs(files, targetCityId, city?.operator || 'GTFS Operator');
      setPreview(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to extract GTFS ZIP archive.';
      setZipError(msg);
      addLog('GTFS ZIP Importer', 'ERROR', msg);
    }
  };

  const handleCommitPreview = () => {
    if (!preview || !preview.canCommit || !localSandboxUnlocked) return;
    setDataset((prev) => mergeCityDataset(prev, preview.dataset, targetCityId));
    const today = new Date().toLocaleDateString('en-CA');
    setCities((prev) =>
      prev.map((c) =>
        c.id === targetCityId
          ? {
              ...c,
              status: DATA_STATUS.SCHEDULED,
              verificationStatus: 'UNVERIFIED',
              lastSuccessfulImport: today,
              dataFreshness: `Imported on ${today}`,
              isImportedDataset: true,
            }
          : c
      )
    );
    addLog(
      'GTFS ZIP Importer',
      'SUCCESS',
      `Committed ${preview.summary.stops} stops, ${preview.summary.routes} routes, ${preview.summary.trips} trips into "${targetCityId}".`
    );
    setPreview(null);
  };

  const handleAddCity = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!localSandboxUnlocked) return;
    const name = newCityName.trim();
    const op = newOperator.trim();
    const lat = newLat.trim() ? Number(newLat) : NaN;
    const lng = newLng.trim() ? Number(newLng) : NaN;

    if (!name || !op) {
      setCityFormError('City name and transport operator are required.');
      return;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setCityFormError('Valid latitude (-90..90) and longitude (-180..180) are required.');
      return;
    }
    const safeUrl = sanitizeHttpUrl(newSourceUrl);
    if (!safeUrl) {
      setCityFormError('Source URL must be a valid http:// or https:// URL.');
      return;
    }
    const id = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    if (cities.some((c) => c.id === id)) {
      setCityFormError(`City ID "${id}" already exists in the registry.`);
      return;
    }

    setCityFormError(null);
    setCities((prev) => [
      ...prev,
      {
        id,
        name,
        state: newState.trim() || 'India',
        operator: op,
        sourceUrl: safeUrl,
        datasetType: 'Admin Registered Feed (Local Sandbox)',
        coverage: `${name} Municipal Area`,
        license: 'Public Transit Portal',
        status: DATA_STATUS.NO_DATA,
        verificationStatus: 'UNVERIFIED',
        lastVerifiedDate: null,
        lastSuccessfulImport: null,
        dataFreshness: 'No dataset imported yet',
        isImportedDataset: false,
        center: [lat, lng],
        zoom: 12,
      },
    ]);
    addLog('Registry', 'SUCCESS', `Registered city "${name}" (${lat.toFixed(4)}, ${lng.toFixed(4)}).`);
    setNewCityName('');
    setNewState('');
    setNewOperator('');
    setNewLat('');
    setNewLng('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
          Admin &amp; GTFS Data Pipeline
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Monitor backend GTFS-Realtime feeds, sync city archives to the Node/Express server, or validate GTFS ZIPs in-browser.
        </p>
      </div>

      {/* Backend Connection & Status */}
      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5" style={{ color: backendError ? 'var(--danger)' : 'var(--success)' }} />
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Backend API Status ({API_BASE || 'Same-Origin /api Proxy'})
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {backendError
                  ? `Offline: ${backendError}`
                  : backendHealth
                  ? `Healthy • Synced feeds: ${backendHealth.syncedFeedsCount} • Supabase sync: ${
                      backendHealth.supabase.enabled ? 'Enabled' : backendHealth.supabase.configured ? 'Configured (disabled)' : 'Not configured'
                    } • Delhi OTD key: ${backendHealth.delhiOtdConfigured ? 'Configured' : 'Using public mirror'}`
                  : 'Checking…'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onRefreshBackend} className="ui-btn px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {/* Backend GTFS Sync form */}
        <div className="surface-muted p-4 grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <label htmlFor="backend-sync-feed" className="block text-[11px] font-bold uppercase mb-1" style={{ color: 'var(--text-secondary)' }}>
              Sync Feed to Backend
            </label>
            <select
              id="backend-sync-feed"
              value={backendSyncFeedId}
              onChange={(e) => setBackendSyncFeedId(e.target.value)}
              className="ui-input w-full px-3 py-2 text-xs font-semibold"
            >
              {(catalog?.coveredBusFeeds || []).filter((f) => f.hasStaticFeed).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.hasLiveFeed ? '🟢 ' : ''}{f.name} ({f.id})
                </option>
              ))}
              {!catalog && <option value="delhi">delhi</option>}
            </select>
          </div>
          <div>
            <label htmlFor="admin-key-input" className="block text-[11px] font-bold uppercase mb-1" style={{ color: 'var(--text-secondary)' }}>
              Admin Key (memory-only, shared across tabs)
            </label>
            <div className="flex gap-2">
              <input
                id="admin-key-input"
                type="password"
                autoComplete="off"
                value={sessionAdminKey}
                onChange={(e) => setSessionAdminKey(e.target.value)}
                placeholder="x-admin-key header value"
                className="ui-input w-full px-3 py-2 text-xs font-mono-num"
              />
              {sessionAdminKey && (
                <button
                  type="button"
                  onClick={() => setSessionAdminKey('')}
                  className="ui-btn px-2.5 py-2 text-[11px] font-semibold shrink-0"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={backendSyncing}
            onClick={() => void handleBackendSync()}
            className="ui-btn-primary px-4 py-2 text-xs"
          >
            {backendSyncing ? 'Downloading & Parsing…' : 'Sync GTFS Feed on Server'}
          </button>
        </div>
        {backendSyncMsg && (
          <div
            role="status"
            className="text-xs font-semibold"
            style={{ color: backendSyncMsg.ok ? 'var(--success)' : 'var(--danger)' }}
          >
            {backendSyncMsg.text}
          </div>
        )}

        {/* Live Feed Health Table */}
        {liveStatuses.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>
                  <th className="py-2 pr-3 font-bold">Network</th>
                  <th className="py-2 pr-3 font-bold">Status</th>
                  <th className="py-2 pr-3 font-bold text-right">Buses</th>
                  <th className="py-2 pr-3 font-bold text-right">Trip Updates</th>
                  <th className="py-2 font-bold text-right">Fix Age</th>
                </tr>
              </thead>
              <tbody>
                {liveStatuses.map((f) => (
                  <tr key={f.id} className="border-b last:border-none" style={{ borderColor: 'var(--border-color)' }}>
                    <td className="py-2 pr-3">
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{f.name}</div>
                      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{f.state}</div>
                    </td>
                    <td className="py-2 pr-3"><TrackingStatusPill status={f.trackingStatus} /></td>
                    <td className="py-2 pr-3 text-right font-mono-num">{f.vehicles?.toLocaleString() ?? '—'}</td>
                    <td className="py-2 pr-3 text-right font-mono-num">{f.tripUpdates?.toLocaleString() ?? '—'}</td>
                    <td className="py-2 text-right font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                      {f.newestFixAgeSec !== null ? formatFreshness(f.newestFixAgeSec) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Browser sandbox lock */}
      <div className="surface-card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 surface-muted flex items-center justify-center shrink-0" style={{ color: 'var(--danger)' }}>
            <Lock className="w-5 h-5" />
          </div>
          <div className="text-xs sm:text-sm space-y-1">
            <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
              {localSandboxUnlocked
                ? 'Local Ephemeral Sandbox Mode Active'
                : 'In-Browser GTFS Sandbox Locked'}
            </div>
            <p style={{ color: 'var(--text-secondary)' }}>
              Production persistence uses Node/Express + Supabase PostgreSQL. Unlock local sandbox mode to test uploading a GTFS ZIP in-browser.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setLocalSandboxUnlocked((v) => !v)}
          className="ui-btn-primary px-4 py-2 text-xs shrink-0"
        >
          {localSandboxUnlocked ? 'Lock Sandbox' : 'Unlock Local Sandbox'}
        </button>
      </div>

      <fieldset disabled={!localSandboxUnlocked} className="border-none p-0 m-0 space-y-6 disabled:opacity-60">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="surface-card p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Upload className="w-5 h-5" style={{ color: 'var(--accent)' }} />
              <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>GTFS ZIP Importer (10-File Spec)</h2>
            </div>

            <div>
              <label htmlFor="admin-city" className="block text-xs font-bold mb-1" style={{ color: 'var(--text-secondary)' }}>
                Target City
              </label>
              <select
                id="admin-city"
                value={targetCityId}
                onChange={(e) => {
                  setTargetCityId(e.target.value);
                  setPreview(null);
                }}
                className="ui-input w-full px-3.5 py-2 text-sm font-semibold"
              >
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.operator})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="gtfs-zip-input" className="block text-xs font-bold mb-1" style={{ color: 'var(--text-secondary)' }}>
                Upload GTFS .zip (stops, routes, trips, stop_times, calendar, shapes…)
              </label>
              <input
                id="gtfs-zip-input"
                type="file"
                accept=".zip"
                onChange={(e) => void handleZipSelect(e)}
                className="ui-input w-full p-2.5 text-xs"
              />
            </div>

            {zipError && (
              <p role="alert" className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
                {zipError}
              </p>
            )}

            {preview && (
              <div className="surface-muted p-4 space-y-3 text-xs">
                <div className="font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                  <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--success)' }} />
                  <span>Import Preview (Review Before Committing)</span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono-num">
                  <div>Stops: {preview.summary.stops}</div>
                  <div>Routes: {preview.summary.routes}</div>
                  <div>Trips: {preview.summary.trips}</div>
                  <div>Stop Times: {preview.summary.stopTimes}</div>
                  <div>Calendars: {preview.summary.calendars}</div>
                  <div>Shapes: {preview.summary.shapes}</div>
                </div>
                {preview.warnings.length > 0 && (
                  <div style={{ color: 'var(--warning)' }}>
                    {preview.warnings.map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                  </div>
                )}
                {preview.rejections.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1" style={{ color: 'var(--danger)' }}>
                    <div className="font-bold">{preview.rejections.length} Rejected Row(s):</div>
                    {preview.rejections.slice(0, 10).map((rej, i) => (
                      <div key={i}>
                        [{rej.file} row {rej.row}] {rej.reason}
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  disabled={!preview.canCommit}
                  onClick={handleCommitPreview}
                  className="ui-btn-primary w-full py-2 text-xs"
                >
                  Confirm &amp; Commit Dataset
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleAddCity} className="surface-card p-6 space-y-3">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-5 h-5" style={{ color: 'var(--accent)' }} />
              <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Register New City</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input type="text" value={newCityName} onChange={(e) => setNewCityName(e.target.value)} placeholder="City Name" className="ui-input px-3.5 py-2 text-sm" />
              <input type="text" value={newState} onChange={(e) => setNewState(e.target.value)} placeholder="State" className="ui-input px-3.5 py-2 text-sm" />
            </div>
            <input type="text" value={newOperator} onChange={(e) => setNewOperator(e.target.value)} placeholder="Transport Operator" className="ui-input w-full px-3.5 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <input type="number" step="any" value={newLat} onChange={(e) => setNewLat(e.target.value)} placeholder="Latitude (e.g., 23.0225)" className="ui-input px-3.5 py-2 text-sm font-mono-num" />
              <input type="number" step="any" value={newLng} onChange={(e) => setNewLng(e.target.value)} placeholder="Longitude (e.g., 72.5714)" className="ui-input px-3.5 py-2 text-sm font-mono-num" />
            </div>
            <input type="url" value={newSourceUrl} onChange={(e) => setNewSourceUrl(e.target.value)} placeholder="Source URL (https://…)" className="ui-input w-full px-3.5 py-2 text-sm" />
            {cityFormError && (
              <p role="alert" className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
                {cityFormError}
              </p>
            )}
            <button type="submit" className="ui-btn-primary w-full py-2 text-sm">
              Add to Registry
            </button>
          </form>
        </div>
      </fieldset>

      <div className="surface-card p-6 space-y-3">
        <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Dataset Import &amp; Sync Logs</h2>
        <div className="surface-muted p-4 space-y-2 max-h-[220px] overflow-y-auto">
          {importLogs.map((log) => (
            <div
              key={log.id}
              className="text-xs py-1.5 border-b last:border-none flex flex-wrap gap-2"
              style={{ borderColor: 'var(--border-color)' }}
            >
              <span className="font-mono-num" style={{ color: 'var(--text-secondary)' }}>{log.time}</span>
              <span className="font-bold" style={{ color: log.status === 'SUCCESS' ? 'var(--success)' : 'var(--danger)' }}>
                [{log.status}]
              </span>
              <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{log.source}:</span>
              <span style={{ color: 'var(--text-secondary)' }}>{log.message}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Bus, Menu, Moon, Settings, Sun, X } from 'lucide-react';
import { useTheme } from './context/ThemeContext';
import { INITIAL_CITIES, INITIAL_DEMO_DATASET } from './data/initialData';
import {
  fetchBackendHealth,
  fetchBusCatalog,
  fetchLiveBuses,
  fetchLiveFeedStatuses,
  type BackendHealth,
  type CatalogResponse,
  type LiveFeedHealthSummary,
} from './services/transitApi';
import type {
  CityRecord,
  GtfsDataset,
  ImportLogEntry,
  LiveVehicleObservation,
} from './types';
import { HomePage } from './pages/HomePage';
import { LiveMapPage } from './pages/LiveMapPage';
import { SearchPage } from './pages/SearchPage';
import { PlanJourneyPage } from './pages/PlanJourneyPage';
import { BusRoutesPage } from './pages/BusRoutesPage';
import { RouteTimetablePage } from './pages/RouteTimetablePage';
import { NearbyStopsPage } from './pages/NearbyStopsPage';
import { CitiesRegistryPage } from './pages/CitiesRegistryPage';
import { AboutPage } from './pages/AboutPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { NotFoundPage } from './pages/NotFoundPage';

let logSeq = 1;
function makeLogId(): string {
  logSeq += 1;
  return `log-${Date.now()}-${logSeq}`;
}

const NAV_ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/live-map', label: 'Live Map' },
  { to: '/search', label: 'All India' },
  { to: '/plan', label: 'Plan Journey' },
  { to: '/routes', label: 'Bus Routes' },
  { to: '/nearby', label: 'Nearby Stops' },
  { to: '/cities', label: 'Cities' },
  { to: '/about', label: 'About' },
];

export default function App() {
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Shared state kept above the router so it survives route changes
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

  // Close mobile menu and scroll to top on route pathname change
  useEffect(() => {
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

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
          <Link
            to="/"
            className="flex items-center gap-2.5 text-left no-underline shrink-0"
          >
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-white"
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
          </Link>

          <nav className="hidden lg:flex items-center gap-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `px-3 py-1.5 text-sm font-semibold no-underline transition-colors ${
                    isActive ? 'ui-tab-active' : 'rounded-lg hover:bg-black/5 dark:hover:bg-white/5'
                  }`
                }
                style={({ isActive }) => (isActive ? undefined : { color: 'var(--text-secondary)' })}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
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

            <NavLink
              to="/admin"
              title="Admin & GTFS Data Pipeline"
              aria-label="Admin & GTFS Data Pipeline"
              className={({ isActive }) =>
                `w-9 h-9 flex items-center justify-center no-underline ${
                  isActive ? 'ui-tab-active rounded-full' : 'ui-btn-icon'
                }`
              }
            >
              <Settings className="w-4 h-4" />
            </NavLink>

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
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `px-3 py-2 text-xs font-semibold text-center no-underline ${
                    isActive ? 'ui-tab-active' : 'ui-btn'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                stats={stats}
                cities={cities}
                dataset={dataset}
                defaultLiveFeed={defaultLiveFeed}
                liveVehicles={homeLiveVehicles}
                liveStatuses={liveStatuses}
                backendError={backendError}
              />
            }
          />
          <Route
            path="/live-map"
            element={
              <LiveMapPage
                cities={cities}
                dataset={dataset}
                catalog={catalog}
                liveStatuses={liveStatuses}
                backendError={backendError}
                defaultLiveFeed={defaultLiveFeed}
                sessionAdminKey={sessionAdminKey}
                onFeedSynced={() => void refreshBackendOverview()}
              />
            }
          />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/plan" element={<PlanJourneyPage dataset={dataset} />} />
          <Route
            path="/routes"
            element={
              <BusRoutesPage
                cities={cities}
                dataset={dataset}
                catalog={catalog}
                liveStatuses={liveStatuses}
              />
            }
          />
          <Route
            path="/routes/local/:routeId"
            element={
              <RouteTimetablePage
                mode="local"
                dataset={dataset}
                liveVehicles={homeLiveVehicles}
              />
            }
          />
          <Route
            path="/routes/:feedId/:routeId"
            element={
              <RouteTimetablePage
                mode="backend"
                dataset={dataset}
                liveVehicles={homeLiveVehicles}
              />
            }
          />
          <Route
            path="/nearby"
            element={
              <NearbyStopsPage
                cities={cities}
                dataset={dataset}
                catalog={catalog}
              />
            }
          />
          <Route
            path="/cities"
            element={
              <CitiesRegistryPage
                cities={cities}
                dataset={dataset}
                catalog={catalog}
                liveStatuses={liveStatuses}
                sessionAdminKey={sessionAdminKey}
                onRefreshCatalog={() => void refreshBackendOverview()}
              />
            }
          />
          <Route path="/about" element={<AboutPage />} />
          <Route
            path="/admin"
            element={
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
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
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
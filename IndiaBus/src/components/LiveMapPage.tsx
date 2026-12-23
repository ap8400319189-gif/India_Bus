import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type L from 'leaflet';
import {
  AlertTriangle,
  Bus,
  Download,
  Layers,
  LocateFixed,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  ServerCrash,
  X,
} from 'lucide-react';
import { IndiaBusMap } from './IndiaBusMap';
import { KanpurSimPanel } from './KanpurSimPanel';
import { SimBusIcon } from './SimBusIcon';
import { TrackingStatusPill, formatFreshness } from './StatusBadge';
import { VehicleInfoPanel } from './VehicleInfoPanel';
import {
  fetchKanpurSimBusDetail,
  fetchKanpurSimStops,
  fetchKanpurSimVehicles,
  searchKanpurSimBuses,
  SIM_DISCLAIMER,
  SIM_TYPE_META,
  type SimBusDetail,
  type SimBusType,
  type SimKnownStop,
  type SimSearchPayload,
  type SimVehiclePosition,
} from '../services/kanpurSimApi';
import {
  fetchLiveBuses,
  fetchServiceAlerts,
  fetchViewportTransit,
  syncCityBusFeed,
  type Bbox,
  type CatalogBusFeed,
  type CatalogResponse,
  type LiveFeedHealthSummary,
  type LiveFeedPayload,
  type ServiceAlertItem,
} from '../services/transitApi';
import type {
  CityRecord,
  GtfsDataset,
  GtfsRoute,
  GtfsStop,
  LatLngTuple,
  LiveMapFocus,
  LiveVehicleObservation,
  TileLayerMode,
  UserLocation,
} from '../types';
import { DATA_STATUS } from '../types';

export const KANPUR_SIM_FEED_ID = 'kanpur-sim';

export const CITY_CENTERS: Record<string, { center: LatLngTuple; zoom: number }> = {
  [KANPUR_SIM_FEED_ID]: { center: [26.4499, 80.3319], zoom: 7 },
  delhi: { center: [28.6139, 77.209], zoom: 11 },
  bengaluru: { center: [12.9716, 77.5946], zoom: 11 },
  mumbai: { center: [19.076, 72.8777], zoom: 11 },
  mtc: { center: [13.0827, 80.2707], zoom: 11 },
  tgsrtc: { center: [17.385, 78.4867], zoom: 9 },
  hyderabad: { center: [17.385, 78.4867], zoom: 11 },
  apsrtc: { center: [16.5062, 80.648], zoom: 8 },
  ahmedabad: { center: [23.0225, 72.5714], zoom: 12 },
  gurugram: { center: [28.4595, 77.0266], zoom: 12 },
  hr: { center: [29.0588, 76.0856], zoom: 8 },
  tricity: { center: [30.7333, 76.7794], zoom: 12 },
  osrtc: { center: [20.2961, 85.8245], zoom: 8 },
  rjrtc: { center: [26.9124, 75.7873], zoom: 7 },
  kanpur: { center: [26.4499, 80.3319], zoom: 12 },
  lucknow: { center: [26.8467, 80.9462], zoom: 12 },
  jaipur: { center: [26.9124, 75.7873], zoom: 12 },
  pune: { center: [18.5204, 73.8567], zoom: 12 },
  kolkata: { center: [22.5726, 88.3639], zoom: 11 },
};

export function LiveMapPage({
  cities,
  dataset,
  catalog,
  liveStatuses = [],
  backendError,
  initialFocus,
  sessionAdminKey,
  onOpenAdmin,
  onInspectBackendRoute,
  onFeedSynced,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  liveStatuses?: LiveFeedHealthSummary[];
  backendError: string | null;
  initialFocus: LiveMapFocus;
  sessionAdminKey: string;
  onOpenAdmin: () => void;
  onInspectBackendRoute: (feedId: string, routeId: string) => void;
  onFeedSynced: () => void;
}) {
  const mapApiRef = useRef<L.Map | null>(null);
  const liveReqIdRef = useRef<number>(0);
  const vpReqIdRef = useRef<number>(0);
  const simReqIdRef = useRef<number>(0);
  const simInFlightRef = useRef<boolean>(false);
  const simDetailReqIdRef = useRef<number>(0);
  const [selectedFeedId, setSelectedFeedId] = useState<string>(
    initialFocus.cityId && initialFocus.cityId !== 'all'
      ? initialFocus.cityId
      : import.meta.env.VITE_DEFAULT_FEED_ID || import.meta.env.VITE_DELHI_FEED_ID || 'delhi'
  );
  const isSimMode = selectedFeedId === KANPUR_SIM_FEED_ID;

  const [mapView, setMapView] = useState<{ center: LatLngTuple; zoom: number }>({
    center: initialFocus.center,
    zoom: initialFocus.zoom,
  });
  const [viewportBbox, setViewportBbox] = useState<Bbox | null>(null);

  const [showRoutes, setShowRoutes] = useState<boolean>(true);
  const [showStops, setShowStops] = useState<boolean>(true);
  const [showLiveBuses, setShowLiveBuses] = useState<boolean>(true);
  const [tileMode, setTileMode] = useState<TileLayerMode>('auto');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LIVE' | 'DELAYED'>('ALL');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [userLoc, setUserLoc] = useState<UserLocation | null>(null);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);

  const [livePayload, setLivePayload] = useState<LiveFeedPayload | null>(null);
  const [liveLoading, setLiveLoading] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const [backendStops, setBackendStops] = useState<GtfsStop[]>([]);
  const [backendRoutes, setBackendRoutes] = useState<GtfsRoute[]>([]);
  const [staticNote, setStaticNote] = useState<string | null>(null);
  const [syncingStatic, setSyncingStatic] = useState<boolean>(false);

  const [alerts, setAlerts] = useState<ServiceAlertItem[]>([]);
  const [showAlerts, setShowAlerts] = useState<boolean>(false);

  // Strictly isolated Kanpur sample-timetable simulation state
  const [simStops, setSimStops] = useState<SimKnownStop[]>([]);
  const [simVehicles, setSimVehicles] = useState<SimVehiclePosition[]>([]);
  const [simTotalRunning, setSimTotalRunning] = useState<number>(0);
  const [simTypeCounts, setSimTypeCounts] = useState<Record<SimBusType, number>>({ J: 0, G: 0, P: 0 });
  const [simServerTimeIst, setSimServerTimeIst] = useState<string | null>(null);
  const [simLoading, setSimLoading] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simTypeFilter, setSimTypeFilter] = useState<'ALL' | SimBusType>('ALL');
  const [simReachingKanpur, setSimReachingKanpur] = useState<boolean>(false);
  const [simQuery, setSimQuery] = useState<string>('');
  const [simSelectedBusNo, setSimSelectedBusNo] = useState<string | null>(null);
  const [simBusDetail, setSimBusDetail] = useState<SimBusDetail | null>(null);
  const [simDetailLoading, setSimDetailLoading] = useState<boolean>(false);
  const [simDetailError, setSimDetailError] = useState<string | null>(null);
  const [simFromQuery, setSimFromQuery] = useState<string>('');
  const [simToQuery, setSimToQuery] = useState<string>('');
  const [simFromCoords, setSimFromCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [simGeoBusy, setSimGeoBusy] = useState<boolean>(false);
  const [simGeoMessage, setSimGeoMessage] = useState<string | null>(null);
  const [simSearchLoading, setSimSearchLoading] = useState<boolean>(false);
  const [simSearchError, setSimSearchError] = useState<string | null>(null);
  const [simSearchResult, setSimSearchResult] = useState<SimSearchPayload | null>(null);

  const catalogFeeds = catalog?.coveredBusFeeds || [];
  const activeFeed: CatalogBusFeed | undefined = useMemo(
    () => (isSimMode ? undefined : catalogFeeds.find((f) => f.id === selectedFeedId)),
    [catalogFeeds, selectedFeedId, isSimMode]
  );
  const statusById = useMemo(() => new Map(liveStatuses.map((s) => [s.id, s])), [liveStatuses]);

  // Sync focus when user navigates here from Cities Registry / Home
  useEffect(() => {
    if (initialFocus.cityId && initialFocus.cityId !== 'all') {
      setSelectedFeedId((prev) => {
        if (prev !== initialFocus.cityId) {
          setLivePayload(null);
          setAlerts([]);
          setShowAlerts(false);
          setSelectedVehicleId(null);
          setSelectedRouteId(null);
          setBackendStops([]);
          setBackendRoutes([]);
          setStaticNote(null);
          setLiveError(null);
        }
        return initialFocus.cityId;
      });
      setMapView({ center: initialFocus.center, zoom: initialFocus.zoom });
    } else if (initialFocus.center) {
      setMapView({ center: initialFocus.center, zoom: initialFocus.zoom });
    }
  }, [initialFocus]);

  // Select center and clear prior feed state immediately to prevent stale cross-city markers
  const switchFeed = useCallback(
    (feedId: string) => {
      liveReqIdRef.current += 1;
      vpReqIdRef.current += 1;
      simReqIdRef.current += 1;
      simDetailReqIdRef.current += 1;
      simInFlightRef.current = false;
      setSelectedFeedId(feedId);
      setSelectedVehicleId(null);
      setSelectedRouteId(null);
      setBackendStops([]);
      setBackendRoutes([]);
      setLivePayload(null);
      setAlerts([]);
      setShowAlerts(false);
      setStaticNote(null);
      setLiveError(null);
      // Clear simulation state when switching away or re-entering cleanly
      setSimVehicles([]);
      setSimTotalRunning(0);
      setSimTypeCounts({ J: 0, G: 0, P: 0 });
      setSimError(null);
      setSimSelectedBusNo(null);
      setSimBusDetail(null);
      setSimDetailError(null);
      setSimSearchResult(null);
      setSimSearchError(null);
      const preset = CITY_CENTERS[feedId];
      if (preset) {
        setMapView(preset);
      } else {
        const localCity = cities.find((c) => c.id === feedId);
        if (localCity) {
          setMapView({ center: localCity.center, zoom: localCity.zoom });
        }
      }
    },
    [cities]
  );

  // Convert API live payload vehicles to frontend LiveVehicleObservation
  const vehicles: LiveVehicleObservation[] = useMemo(() => {
    if (isSimMode || !livePayload || livePayload.mode !== 'live') return [];
    const feedTsMs = (livePayload.feedTimestamp || Math.floor(Date.now() / 1000)) * 1000;
    return livePayload.vehicles.map((v) => ({
      ...v,
      routeNumber: v.routeShortName || v.routeId,
      feedTimestamp: feedTsMs,
    }));
  }, [livePayload, isSimMode]);

  // Client-side instant search & status filtering
  const filteredVehicles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (statusFilter !== 'ALL' && v.trackingStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        v.vehicleId.toLowerCase().includes(q) ||
        (v.label || '').toLowerCase().includes(q) ||
        (v.licensePlate || '').toLowerCase().includes(q) ||
        (v.routeId || '').toLowerCase().includes(q) ||
        (v.routeShortName || '').toLowerCase().includes(q) ||
        (v.routeLongName || '').toLowerCase().includes(q) ||
        (v.origin || '').toLowerCase().includes(q) ||
        (v.destination || '').toLowerCase().includes(q) ||
        (v.nextStopName || '').toLowerCase().includes(q)
      );
    });
  }, [vehicles, searchQuery, statusFilter]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.vehicleId === selectedVehicleId) || null,
    [vehicles, selectedVehicleId]
  );

  // Fetch live vehicles for active GTFS-RT feed every 15s (skipped completely in simulated mode)
  const loadLive = useCallback(async () => {
    if (!selectedFeedId || isSimMode) return;
    const reqId = ++liveReqIdRef.current;
    const requestedFeed = selectedFeedId;
    setLiveLoading(true);
    try {
      const payload = await fetchLiveBuses(requestedFeed);
      if (reqId !== liveReqIdRef.current) return;
      setLivePayload(payload);
      setLiveError(payload.error || null);
      if (payload.vehicles.length > 0 && !CITY_CENTERS[requestedFeed]) {
        const first = payload.vehicles[0];
        setMapView({ center: [first.lat, first.lng], zoom: 11 });
      }
    } catch (err) {
      if (reqId !== liveReqIdRef.current) return;
      setLiveError(err instanceof Error ? err.message : 'Unable to reach IndiaBus backend.');
    } finally {
      if (reqId === liveReqIdRef.current) setLiveLoading(false);
    }
  }, [selectedFeedId, isSimMode]);

  useEffect(() => {
    if (isSimMode) return;
    void loadLive();
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void loadLive();
    }, 15000);
    return () => window.clearInterval(id);
  }, [loadLive, autoRefresh, isSimMode]);

  // Fetch service alerts when GTFS-RT feed changes
  useEffect(() => {
    if (isSimMode) {
      setAlerts([]);
      return;
    }
    let cancelled = false;
    fetchServiceAlerts(selectedFeedId)
      .then((res) => {
        if (!cancelled) setAlerts(res.alerts || []);
      })
      .catch(() => {
        if (!cancelled) setAlerts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedFeedId, isSimMode]);

  // Load static GTFS stops/routes from backend viewport only if feed is synced (skipped in simulated mode)
  const isFeedSynced = useMemo(
    () => !isSimMode && Boolean(catalog?.syncedFeeds?.some((s) => s.feedId === selectedFeedId)),
    [catalog?.syncedFeeds, selectedFeedId, isSimMode]
  );

  // --- Isolated Kanpur sample-timetable polling (5s, pause when hidden, no overlapping requests) ---
  useEffect(() => {
    if (!isSimMode) return;
    const controller = new AbortController();
    fetchKanpurSimStops(controller.signal)
      .then((res) => setSimStops(res.stops))
      .catch(() => {
        // Vehicles endpoint surfaces offline error cleanly
      });
    return () => controller.abort();
  }, [isSimMode]);

  const loadSimVehicles = useCallback(
    async (force = false) => {
      if (!isSimMode) return;
      if (!force && simInFlightRef.current) return;
      simInFlightRef.current = true;
      const reqId = ++simReqIdRef.current;
      if (force) setSimLoading(true);
      try {
        const payload = await fetchKanpurSimVehicles({
          type: simTypeFilter === 'ALL' ? undefined : simTypeFilter,
          q: simQuery.trim() || undefined,
          reaching: simReachingKanpur ? 'Kanpur' : undefined,
        });
        if (reqId !== simReqIdRef.current) return;
        setSimVehicles(payload.vehicles);
        setSimTotalRunning(payload.totalRunning);
        setSimTypeCounts(payload.typeCounts);
        setSimServerTimeIst(payload.serverTime.ist);
        setSimError(null);
      } catch (err) {
        if (reqId !== simReqIdRef.current) return;
        setSimError(
          err instanceof Error
            ? `Simulation unavailable: ${err.message}`
            : 'Unable to reach Kanpur simulation API on backend.'
        );
      } finally {
        if (reqId === simReqIdRef.current) {
          setSimLoading(false);
          simInFlightRef.current = false;
        }
      }
    },
    [isSimMode, simTypeFilter, simQuery, simReachingKanpur]
  );

  useEffect(() => {
    if (!isSimMode) return;
    void loadSimVehicles(true);
    if (!autoRefresh) return;

    const tick = () => {
      if (document.hidden) return;
      void loadSimVehicles(false);
    };
    const id = window.setInterval(tick, 5000);
    const onVisibility = () => {
      if (!document.hidden) void loadSimVehicles(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isSimMode, autoRefresh, loadSimVehicles]);

  const selectSimBus = useCallback((busNo: string) => {
    const reqId = ++simDetailReqIdRef.current;
    setSimSelectedBusNo(busNo);
    setSimDetailLoading(true);
    setSimDetailError(null);
    fetchKanpurSimBusDetail(busNo)
      .then((res) => {
        if (reqId !== simDetailReqIdRef.current) return;
        setSimBusDetail(res.bus);
        setSimDetailError(null);
      })
      .catch((err) => {
        if (reqId !== simDetailReqIdRef.current) return;
        setSimDetailError(err instanceof Error ? err.message : 'Unable to load bus timetable.');
      })
      .finally(() => {
        if (reqId === simDetailReqIdRef.current) setSimDetailLoading(false);
      });
  }, []);

  // Keep open simulated bus detail clock-fresh every 5s when running
  useEffect(() => {
    if (!isSimMode || !simSelectedBusNo || !autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const reqId = ++simDetailReqIdRef.current;
      fetchKanpurSimBusDetail(simSelectedBusNo)
        .then((res) => {
          if (reqId === simDetailReqIdRef.current) setSimBusDetail(res.bus);
        })
        .catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [isSimMode, simSelectedBusNo, autoRefresh]);

  const handleSimUseMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setSimGeoMessage('Geolocation is not supported by your browser.');
      return;
    }
    setSimGeoBusy(true);
    setSimGeoMessage('Requesting location (not stored)…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSimFromCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setSimFromQuery('My location');
        setSimGeoBusy(false);
        setSimGeoMessage(null);
      },
      (err) => {
        setSimGeoBusy(false);
        setSimGeoMessage(
          err.code === 1
            ? 'Location permission denied. Type a city instead.'
            : err.code === 3
            ? 'Location request timed out.'
            : 'Unable to retrieve your location.'
        );
      },
      { timeout: 10000 }
    );
  }, []);

  const handleSimSearchSubmit = useCallback(async () => {
    if (!simFromQuery.trim() && !simFromCoords) {
      setSimSearchError('Enter a From place or use your location.');
      return;
    }
    setSimSearchLoading(true);
    setSimSearchError(null);
    try {
      const payload = await searchKanpurSimBuses({
        from: simFromCoords ? 'My location' : simFromQuery.trim(),
        fromLat: simFromCoords?.lat,
        fromLng: simFromCoords?.lng,
        to: simToQuery.trim() || undefined,
      });
      setSimSearchResult(payload);
      if (payload.fromPlace) {
        setMapView({ center: [payload.fromPlace.lat, payload.fromPlace.lon], zoom: 8 });
      }
    } catch (err) {
      setSimSearchResult(null);
      setSimSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSimSearchLoading(false);
    }
  }, [simFromQuery, simToQuery, simFromCoords]);

  const loadViewportStatic = useCallback(
    async (force = false) => {
      if (!viewportBbox || !selectedFeedId) return;
      if (!force && !isFeedSynced) {
        setBackendStops([]);
        setBackendRoutes([]);
        setStaticNote(null);
        return;
      }
      const reqId = ++vpReqIdRef.current;
      const requestedFeed = selectedFeedId;
      try {
        const data = await fetchViewportTransit(requestedFeed, viewportBbox, {
          limitStops: 500,
          limitRoutes: 35,
        });
        if (reqId !== vpReqIdRef.current) return;
        setBackendStops(
          data.stops.map((s) => ({
            ...s,
            cityId: requestedFeed,
          }))
        );
        setBackendRoutes(
          data.routes.map((r) => ({
            route_id: r.route_id,
            route_short_name: r.route_short_name,
            route_long_name: r.route_long_name,
            route_type: r.route_type,
            route_color: r.route_color,
            cityId: requestedFeed,
            operator: r.operator,
            status: activeFeed?.hasLiveFeed ? DATA_STATUS.LIVE : DATA_STATUS.SCHEDULED,
            verificationStatus: 'UNVERIFIED',
            origin: r.origin,
            destination: r.destination,
            distanceKm: r.distance_km,
            durationMin: r.duration_min,
            shapeCoords: r.shapeCoords,
          }))
        );
        setStaticNote(
          `Synced: ${data.totalRoutesInCity.toLocaleString()} routes, ${data.totalStopsInCity.toLocaleString()} stops`
        );
      } catch {
        if (reqId !== vpReqIdRef.current) return;
        // Feed not synced on backend yet — fall back cleanly to local dataset for matching city
        setBackendStops([]);
        setBackendRoutes([]);
        setStaticNote(null);
      }
    },
    [viewportBbox, selectedFeedId, isFeedSynced, activeFeed?.hasLiveFeed]
  );

  useEffect(() => {
    void loadViewportStatic();
  }, [loadViewportStatic]);

  const handleSyncStatic = async () => {
    const syncFeed = selectedFeedId;
    setSyncingStatic(true);
    setStaticNote('Downloading and indexing GTFS ZIP on backend…');
    try {
      const res = await syncCityBusFeed(syncFeed, { adminKey: sessionAdminKey });
      if (selectedFeedId !== syncFeed) return;
      setStaticNote(
        `Synced ${res.routesCount.toLocaleString()} routes & ${res.stopsCount.toLocaleString()} stops`
      );
      onFeedSynced();
      await loadViewportStatic(true);
      await loadLive();
    } catch (err) {
      setStaticNote(
        err instanceof Error
          ? `Sync unavailable: ${err.message}`
          : 'Sync failed. Enter your Admin Key in Sync & Admin or set ALLOW_DEV_SYNC=true on the backend.'
      );
    } finally {
      setSyncingStatic(false);
    }
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setGeoMessage('Geolocation is not supported by your browser.');
      return;
    }
    setGeoMessage('Requesting location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc: UserLocation = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: 'Your Location',
        };
        setUserLoc(loc);
        setMapView({ center: [loc.lat, loc.lng], zoom: 14 });
        setGeoMessage(null);
      },
      (err) => {
        setGeoMessage(
          err.code === 1
            ? 'Location permission denied.'
            : err.code === 3
            ? 'Location request timed out.'
            : 'Unable to retrieve your location.'
        );
      },
      { timeout: 10000 }
    );
  };

  // Combine backend stops/routes with local dataset fallback when feed matches local city (e.g., demo Kanpur)
  const localStopsForFeed = useMemo(
    () => dataset.stops.filter((s) => s.cityId === selectedFeedId),
    [dataset.stops, selectedFeedId]
  );
  const localRoutesForFeed = useMemo(
    () => dataset.routes.filter((r) => r.cityId === selectedFeedId),
    [dataset.routes, selectedFeedId]
  );
  const displayStops = isSimMode ? [] : backendStops.length > 0 ? backendStops : localStopsForFeed;
  const displayRoutes = isSimMode ? [] : backendRoutes.length > 0 ? backendRoutes : localRoutesForFeed;

  const mergedStatus = isSimMode
    ? 'SIMULATED'
    : livePayload?.trackingStatus ?? (displayRoutes.length > 0 ? 'SCHEDULED' : 'UNAVAILABLE');
  const feedAgeSec =
    !isSimMode && livePayload?.feedTimestamp
      ? Math.max(0, Math.floor(Date.now() / 1000) - livePayload.feedTimestamp)
      : undefined;

  const handleViewportChange = useCallback((bbox: Bbox) => {
    setViewportBbox(bbox);
  }, []);

  const cycleTileLayer = () => {
    const order: TileLayerMode[] = ['auto', 'osm', 'positron', 'dark'];
    setTileMode((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  };

  const quickMatches = useMemo(() => {
    if (!searchQuery.trim()) return filteredVehicles.slice(0, 12);
    return filteredVehicles.slice(0, 20);
  }, [filteredVehicles, searchQuery]);

  const simSearchMarkers = useMemo(
    () =>
      isSimMode && simSearchResult
        ? {
            from: {
              lat: simSearchResult.fromPlace.lat,
              lng: simSearchResult.fromPlace.lon,
              label: simSearchResult.fromPlace.label,
            },
            to: simSearchResult.toPlace
              ? {
                  lat: simSearchResult.toPlace.lat,
                  lng: simSearchResult.toPlace.lon,
                  label: simSearchResult.toPlace.label,
                }
              : null,
          }
        : null,
    [isSimMode, simSearchResult]
  );

  return (
    <div className="space-y-4">
      {/* Live / Simulated feed status header bar */}
      <div className="surface-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{
              backgroundColor: isSimMode
                ? 'var(--sim-soft)'
                : mergedStatus === 'LIVE'
                ? 'var(--success-soft)'
                : mergedStatus === 'DELAYED'
                ? 'var(--warning-soft)'
                : 'var(--bg-muted)',
              color: isSimMode
                ? 'var(--sim)'
                : mergedStatus === 'LIVE'
                ? 'var(--success)'
                : mergedStatus === 'DELAYED'
                ? 'var(--warning)'
                : 'var(--text-secondary)',
            }}
          >
            {backendError ? <ServerCrash className="w-5 h-5" /> : <Radio className="w-5 h-5" />}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <TrackingStatusPill status={mergedStatus} freshnessSec={feedAgeSec} />
              <span className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                {isSimMode
                  ? 'Kanpur (Simulated)'
                  : activeFeed?.name || cities.find((c) => c.id === selectedFeedId)?.name || selectedFeedId}
              </span>
              {isSimMode ? (
                <span className="text-xs font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                  {simTotalRunning} running (sample timetable)
                </span>
              ) : (
                livePayload && livePayload.mode === 'live' && (
                  <span className="text-xs font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                    {livePayload.liveCount} live • {livePayload.delayedCount} delayed
                    {livePayload.tripUpdatesCount > 0 && ` • ${livePayload.tripUpdatesCount} trip updates`}
                  </span>
                )
              )}
            </div>
            <div
              className="text-xs font-medium"
              style={{ color: isSimMode ? 'var(--sim)' : 'var(--text-secondary)' }}
            >
              {isSimMode
                ? simError || `${SIM_DISCLAIMER} Sample timings only — no GPS or real vehicle tracking.`
                : backendError
                ? `Backend offline (${backendError}). Start IndiaBus/server to enable live GTFS-RT feeds.`
                : liveError
                ? liveError
                : livePayload?.mode === 'schedule_only'
                ? `${livePayload.source}. Showing schedule-based routes and stops only — no fake live markers.`
                : livePayload?.attribution || livePayload?.source || 'Connecting to GTFS-Realtime pipeline…'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isSimMode && alerts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAlerts((v) => !v)}
              className="ui-btn px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5"
              style={{ color: 'var(--warning)' }}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{alerts.length} Alert{alerts.length === 1 ? '' : 's'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className="ui-btn px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
            aria-pressed={autoRefresh}
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{autoRefresh ? (isSimMode ? 'Auto 5s' : 'Auto 15s') : 'Paused'}</span>
          </button>
          <button
            type="button"
            onClick={() => (isSimMode ? void loadSimVehicles(true) : void loadLive())}
            disabled={isSimMode ? simLoading : liveLoading}
            className="ui-btn px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${(isSimMode ? simLoading : liveLoading) ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button type="button" onClick={onOpenAdmin} className="ui-btn-primary px-3.5 py-1.5 text-xs">
            Sync &amp; Admin
          </button>
        </div>
      </div>

      {/* Service alerts drawer */}
      {!isSimMode && showAlerts && alerts.length > 0 && (
        <div className="surface-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--warning)' }}>
              <AlertTriangle className="w-4 h-4" />
              <span>Active Service Alerts ({alerts.length})</span>
            </h2>
            <button type="button" onClick={() => setShowAlerts(false)} className="ui-btn-icon w-7 h-7 flex items-center justify-center">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {alerts.map((a) => (
              <div key={a.id} className="surface-muted p-3 text-xs space-y-1">
                <div className="font-bold" style={{ color: 'var(--text-primary)' }}>{a.headerText}</div>
                {a.descriptionText && a.descriptionText !== a.headerText && (
                  <p style={{ color: 'var(--text-secondary)' }}>{a.descriptionText}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="surface-card p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <select
            aria-label="Select city or transit feed"
            value={selectedFeedId}
            onChange={(e) => switchFeed(e.target.value)}
            className="ui-input px-3.5 py-2 text-sm font-semibold cursor-pointer md:w-[320px] shrink-0"
          >
            <optgroup label="Simulated (Sample Timetable — No GPS)">
              <option value={KANPUR_SIM_FEED_ID}>
                [SIMULATED] Kanpur (Simulated) — UP
              </option>
            </optgroup>
            {catalogFeeds.length > 0 ? (
              <>
                <optgroup label="GTFS-Realtime Endpoints">
                  {catalogFeeds
                    .filter((f) => f.hasLiveFeed)
                    .map((f) => {
                      const st = statusById.get(f.id)?.trackingStatus;
                      const prefix =
                        st === 'LIVE' ? '🟢 ' : st === 'DELAYED' ? '🟡 ' : st === 'UNAVAILABLE' ? '⚪ ' : '';
                      const tag = st ? `[${st}] ` : '';
                      return (
                        <option key={f.id} value={f.id}>
                          {prefix}{tag}{f.name} — {f.state}
                        </option>
                      );
                    })}
                </optgroup>
                <optgroup label="Schedule-Only Static GTFS">
                  {catalogFeeds
                    .filter((f) => !f.hasLiveFeed)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} — {f.state}
                      </option>
                    ))}
                </optgroup>
              </>
            ) : (
              <optgroup label="Local / Fallback Cities">
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.state})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {!isSimMode ? (
            <>
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--text-secondary)' }}
                />
                <input
                  aria-label="Search live buses by route, vehicle ID, origin, destination, or stop"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search route no., bus plate, origin, destination, or next stop…"
                  className="ui-input w-full pl-9 pr-8 py-2 text-sm"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 bg-transparent border-none cursor-pointer"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {activeFeed?.hasStaticFeed && backendRoutes.length === 0 && (
                <button
                  type="button"
                  onClick={() => void handleSyncStatic()}
                  disabled={syncingStatic}
                  className="ui-btn px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                  style={{ color: 'var(--accent)' }}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{syncingStatic ? 'Syncing…' : 'Load Routes & Stops'}</span>
                </button>
              )}
            </>
          ) : (
            <div
              className="flex-1 min-w-0 rounded-xl px-3 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2"
              style={{ backgroundColor: 'var(--sim-soft)', color: 'var(--sim)' }}
            >
              <span>{SIM_DISCLAIMER}</span>
              <span className="font-mono-num text-[11px] opacity-85">
                {simServerTimeIst || 'Asia/Kolkata clock'}
              </span>
            </div>
          )}
        </div>

        {!isSimMode && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="surface-muted p-0.5 inline-flex items-center gap-0.5" role="group" aria-label="Tracking status filter">
              {(['ALL', 'LIVE', 'DELAYED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={statusFilter === st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1 text-[11px] font-bold border-none cursor-pointer rounded-lg ${
                    statusFilter === st ? 'ui-tab-active' : 'bg-transparent'
                  }`}
                  style={statusFilter === st ? undefined : { color: 'var(--text-secondary)' }}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={showLiveBuses}
                onClick={() => setShowLiveBuses((v) => !v)}
                className={`px-3 py-1.5 text-xs font-bold border-none cursor-pointer ${
                  showLiveBuses ? 'ui-tab-active' : 'ui-btn'
                }`}
              >
                Buses ({filteredVehicles.length})
              </button>
              <button
                type="button"
                aria-pressed={showStops}
                onClick={() => setShowStops((v) => !v)}
                className={`px-3 py-1.5 text-xs font-bold border-none cursor-pointer ${
                  showStops ? 'ui-tab-active' : 'ui-btn'
                }`}
              >
                Stops ({displayStops.length})
              </button>
              <button
                type="button"
                aria-pressed={showRoutes}
                onClick={() => setShowRoutes((v) => !v)}
                className={`px-3 py-1.5 text-xs font-bold border-none cursor-pointer ${
                  showRoutes ? 'ui-tab-active' : 'ui-btn'
                }`}
              >
                Routes ({displayRoutes.length})
              </button>
            </div>
          </div>
        )}
      </div>

      {!isSimMode && staticNote && (
        <div className="text-xs px-1 flex items-center justify-between gap-2" style={{ color: 'var(--text-secondary)' }}>
          <span>{staticNote}</span>
          {geoMessage && <span style={{ color: 'var(--warning)' }}>{geoMessage}</span>}
        </div>
      )}
      {!isSimMode && !staticNote && geoMessage && (
        <div className="text-xs px-1" style={{ color: 'var(--warning)' }}>
          {geoMessage}
        </div>
      )}

      {/* Main split workspace: Map + Side panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 relative min-w-0">
          <IndiaBusMap
            center={mapView.center}
            zoom={mapView.zoom}
            heightClass="h-[460px] sm:h-[600px]"
            dataset={dataset}
            routes={displayRoutes}
            stops={displayStops}
            liveVehicles={isSimMode ? [] : filteredVehicles}
            simVehicles={isSimMode ? simVehicles : []}
            selectedSimBusNo={isSimMode ? simSelectedBusNo : null}
            highlightedSimPath={isSimMode && simBusDetail ? simBusDetail.path : null}
            highlightedSimStops={isSimMode && simBusDetail ? simBusDetail.stops : null}
            highlightedSimColor={isSimMode && simBusDetail ? SIM_TYPE_META[simBusDetail.type].color : null}
            simSearchMarkers={simSearchMarkers}
            selectedRouteId={isSimMode ? null : selectedRouteId}
            selectedVehicleId={isSimMode ? null : selectedVehicleId}
            userLocation={isSimMode ? null : userLoc}
            showRoutes={!isSimMode && showRoutes}
            showStops={!isSimMode && showStops}
            showLiveVehicles={!isSimMode && showLiveBuses}
            tileLayerMode={tileMode}
            onSelectVehicle={(v) => {
              setSelectedVehicleId(v.vehicleId);
              if (v.routeId) setSelectedRouteId(v.routeId);
            }}
            onSelectSimVehicle={(v) => selectSimBus(v.serviceNo)}
            onSelectRoute={(rt) => setSelectedRouteId(rt.route_id)}
            onViewportChange={handleViewportChange}
            mapApiRef={mapApiRef}
          />

          {/* Map Controls */}
          <div className="absolute top-4 right-4 z-20 flex flex-col gap-2">
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => mapApiRef.current?.zoomIn()}
              className="w-9 h-9 ui-btn-icon flex items-center justify-center"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => mapApiRef.current?.zoomOut()}
              className="w-9 h-9 ui-btn-icon flex items-center justify-center"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Locate me"
              title="Use my location"
              onClick={isSimMode ? handleSimUseMyLocation : handleLocateMe}
              className="w-9 h-9 ui-btn-icon flex items-center justify-center"
            >
              <LocateFixed className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Reset map view"
              title="Reset view"
              onClick={() => {
                const preset =
                  CITY_CENTERS[selectedFeedId] ||
                  (vehicles[0]
                    ? { center: [vehicles[0].lat, vehicles[0].lng] as LatLngTuple, zoom: 11 }
                    : { center: [22.5937, 78.9629] as LatLngTuple, zoom: 5 });
                setMapView(preset);
              }}
              className="w-9 h-9 ui-btn-icon flex items-center justify-center"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label={`Switch map tiles (current: ${tileMode})`}
              title={`Map style: ${tileMode} (click to cycle)`}
              onClick={cycleTileLayer}
              className="w-9 h-9 ui-btn-icon flex items-center justify-center"
            >
              <Layers className="w-4 h-4" />
            </button>
          </div>

          {/* Map Legend */}
          <div
            className="absolute bottom-8 sm:bottom-4 left-3 right-3 sm:left-4 sm:right-auto z-20 surface-card px-2.5 py-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-bold"
            style={{ color: 'var(--text-secondary)' }}
          >
            {isSimMode ? (
              <>
                <span className="inline-flex items-center gap-1" style={{ color: SIM_TYPE_META.J.color }}>
                  <SimBusIcon type="J" size={14} /> Janrath
                </span>
                <span className="inline-flex items-center gap-1" style={{ color: SIM_TYPE_META.G.color }}>
                  <SimBusIcon type="G" size={14} /> Government
                </span>
                <span className="inline-flex items-center gap-1" style={{ color: SIM_TYPE_META.P.color }}>
                  <SimBusIcon type="P" size={14} /> Private
                </span>
                <span className="uppercase" style={{ color: 'var(--sim)' }}>
                  SIMULATED • Sample only
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#10B981' }} /> LIVE
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#F59E0B' }} /> DELAYED
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} /> STOP
                </span>
              </>
            )}
            <span className="uppercase opacity-75">Tiles: {tileMode}</span>
          </div>
        </div>

        {/* Right Side Panel */}
        <div className="lg:col-span-4 space-y-4 min-w-0">
          {isSimMode ? (
            <KanpurSimPanel
              knownStops={simStops}
              vehicles={simVehicles}
              totalRunning={simTotalRunning}
              typeCounts={simTypeCounts}
              serverTimeIst={simServerTimeIst}
              loading={simLoading}
              error={simError}
              typeFilter={simTypeFilter}
              quickReachingKanpur={simReachingKanpur}
              searchQuery={simQuery}
              onChangeTypeFilter={setSimTypeFilter}
              onToggleReachingKanpur={() => setSimReachingKanpur((v) => !v)}
              onApplyJanrathNow={() => {
                setSimTypeFilter('J');
                setSimReachingKanpur(false);
              }}
              onClearFilters={() => {
                setSimTypeFilter('ALL');
                setSimReachingKanpur(false);
                setSimQuery('');
              }}
              onChangeSearchQuery={setSimQuery}
              selectedBusDetail={simBusDetail}
              selectedBusNo={simSelectedBusNo}
              detailLoading={simDetailLoading}
              detailError={simDetailError}
              onSelectBus={selectSimBus}
              onCloseDetail={() => {
                setSimSelectedBusNo(null);
                setSimBusDetail(null);
                setSimDetailError(null);
              }}
              fromQuery={simFromQuery}
              toQuery={simToQuery}
              fromCoords={simFromCoords}
              onChangeFromQuery={setSimFromQuery}
              onChangeToQuery={setSimToQuery}
              onClearFromCoords={() => setSimFromCoords(null)}
              onUseMyLocation={handleSimUseMyLocation}
              geoBusy={simGeoBusy}
              geoMessage={simGeoMessage}
              onSwapPlaces={() => {
                const nextFrom = simToQuery;
                const nextTo = simFromCoords ? '' : simFromQuery;
                setSimFromCoords(null);
                setSimFromQuery(nextFrom);
                setSimToQuery(nextTo);
              }}
              onSubmitSearch={() => void handleSimSearchSubmit()}
              onClearSearch={() => {
                setSimSearchResult(null);
                setSimSearchError(null);
                setSimFromCoords(null);
              }}
              searchLoading={simSearchLoading}
              searchError={simSearchError}
              searchResult={simSearchResult}
            />
          ) : (
            <>
              {selectedVehicle && (
            <VehicleInfoPanel
              vehicle={selectedVehicle}
              onClose={() => {
                setSelectedVehicleId(null);
                setSelectedRouteId(null);
              }}
              onInspectRoute={(routeId) => onInspectBackendRoute(selectedFeedId, routeId)}
            />
          )}

          <div className="surface-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <Bus className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>Tracked Buses ({filteredVehicles.length})</span>
              </h2>
              {livePayload?.lastUpdated && (
                <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                  {new Date(livePayload.lastUpdated).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    timeZone: 'Asia/Kolkata',
                  })} IST
                </span>
              )}
            </div>

            {liveLoading && vehicles.length === 0 ? (
              <div className="py-10 text-center text-xs space-y-2" style={{ color: 'var(--text-secondary)' }}>
                <RefreshCw className="w-5 h-5 mx-auto animate-spin" style={{ color: 'var(--accent)' }} />
                <div>Fetching GTFS-Realtime protobuf positions…</div>
              </div>
            ) : filteredVehicles.length === 0 ? (
              <div className="surface-muted p-4 text-center space-y-2 text-xs">
                <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
                  {vehicles.length === 0 ? 'No Live Vehicles Reported' : 'No Matching Buses'}
                </div>
                <p style={{ color: 'var(--text-secondary)' }}>
                  {vehicles.length === 0
                    ? activeFeed && !activeFeed.hasLiveFeed
                      ? `${activeFeed.name} publishes static GTFS schedules only. No public live GPS feed exists for this agency.`
                      : 'No active GPS transmissions match right now (check if buses are in depot hours or backend is running).'
                    : 'Try clearing your search or status filter.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {quickMatches.map((v) => {
                  const isActive = selectedVehicleId === v.vehicleId;
                  return (
                    <button
                      type="button"
                      key={v.vehicleId}
                      onClick={() => {
                        setSelectedVehicleId(v.vehicleId);
                        if (v.routeId) setSelectedRouteId(v.routeId);
                        setMapView({ center: [v.lat, v.lng], zoom: 14 });
                      }}
                      className="w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-muted)',
                        borderColor: isActive ? 'var(--accent)' : 'var(--border-color)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num text-xs font-extrabold truncate" style={{ color: 'var(--text-primary)' }}>
                            {v.routeShortName || v.routeNumber || v.vehicleId}
                          </span>
                          <span className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                            {v.licensePlate || v.vehicleId}
                          </span>
                        </div>
                        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          {v.nextStopName
                            ? `Next: ${v.nextStopName}`
                            : v.routeLongName || `${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}`}
                        </div>
                      </div>
                      <span
                        className="shrink-0 text-[10px] font-mono-num font-bold px-2 py-0.5 rounded-full"
                        style={{
                          color: v.trackingStatus === 'LIVE' ? 'var(--success)' : 'var(--warning)',
                          backgroundColor: v.trackingStatus === 'LIVE' ? 'var(--success-soft)' : 'var(--warning-soft)',
                        }}
                      >
                        {formatFreshness(v.freshnessSec)}
                      </span>
                    </button>
                  );
                })}
                {filteredVehicles.length > quickMatches.length && (
                  <div className="text-[11px] text-center pt-1" style={{ color: 'var(--text-secondary)' }}>
                    Showing {quickMatches.length} of {filteredVehicles.length}. Filter by route or plate to narrow down.
                  </div>
                )}
              </div>
            )}
          </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

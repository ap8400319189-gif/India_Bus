import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useTheme } from '../context/ThemeContext';
import { clusterPoints, type Bbox } from '../services/transitApi';
import { escapeHtml } from '../utils/gtfs';
import { formatFreshness } from './StatusBadge';
import { getSimBusSvgMarkup } from './SimBusIcon';
import {
  SIM_DISCLAIMER,
  SIM_TYPE_META,
  type SimStopTimeEntry,
  type SimVehiclePosition,
} from '../services/kanpurSimApi';
import type {
  GtfsDataset,
  GtfsRoute,
  GtfsStop,
  LatLngTuple,
  LiveVehicleObservation,
  RaptorJourney,
  TileLayerMode,
  UserLocation,
} from '../types';

export interface SimSearchMapMarkers {
  from?: { lat: number; lng: number; label: string } | null;
  to?: { lat: number; lng: number; label: string } | null;
}

export interface IndiaBusMapProps {
  center?: LatLngTuple;
  zoom?: number;
  heightClass?: string;
  dataset: GtfsDataset;
  routes?: GtfsRoute[];
  stops?: GtfsStop[];
  liveVehicles?: LiveVehicleObservation[];
  simVehicles?: SimVehiclePosition[];
  selectedSimBusNo?: string | null;
  highlightedSimPath?: LatLngTuple[] | null;
  highlightedSimStops?: SimStopTimeEntry[] | null;
  highlightedSimColor?: string | null;
  simSearchMarkers?: SimSearchMapMarkers | null;
  selectedRouteId?: string | null;
  selectedVehicleId?: string | null;
  highlightedJourney?: RaptorJourney | null;
  userLocation?: UserLocation | null;
  radiusMeters?: number | null;
  showRoutes?: boolean;
  showStops?: boolean;
  showLiveVehicles?: boolean;
  tileLayerMode?: TileLayerMode;
  onSelectStop?: ((stop: GtfsStop) => void) | null;
  onSelectVehicle?: ((vehicle: LiveVehicleObservation) => void) | null;
  onSelectSimVehicle?: ((vehicle: SimVehiclePosition) => void) | null;
  onSelectRoute?: ((route: GtfsRoute) => void) | null;
  onViewportChange?: ((bbox: Bbox, zoom: number) => void) | null;
  mapApiRef?: React.MutableRefObject<L.Map | null> | null;
}

const NO_ROUTES: GtfsRoute[] = [];
const NO_STOPS: GtfsStop[] = [];
const NO_VEHICLES: LiveVehicleObservation[] = [];
const NO_SIM_VEHICLES: SimVehiclePosition[] = [];

function createRoutePopupElement(rt: GtfsRoute, pointCount: number): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '175px';

  const title = document.createElement('div');
  title.style.fontWeight = '800';
  title.style.fontSize = '13px';
  title.style.color = 'var(--text-primary)';
  title.textContent = `${rt.route_short_name} • ${rt.route_long_name}`;

  const op = document.createElement('div');
  op.style.fontSize = '11px';
  op.style.color = 'var(--text-secondary)';
  op.style.marginTop = '2px';
  op.textContent = rt.operator;

  const meta = document.createElement('div');
  meta.style.fontSize = '10px';
  meta.style.marginTop = '4px';
  meta.style.color = 'var(--text-secondary)';
  meta.style.fontFamily = "'JetBrains Mono', monospace";
  const parts = [`${pointCount} pts`, rt.verificationStatus];
  if (typeof rt.distanceKm === 'number') parts.push(`${rt.distanceKm.toFixed(1)} km`);
  meta.textContent = parts.join(' • ');

  wrap.append(title, op, meta);
  return wrap;
}

function createStopPopupElement(st: GtfsStop, subtitle?: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '160px';

  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.fontSize = '13px';
  title.style.color = 'var(--text-primary)';
  title.textContent = st.stop_name;

  const sub = document.createElement('div');
  sub.style.fontSize = '11px';
  sub.style.color = 'var(--text-secondary)';
  sub.style.marginTop = '2px';
  sub.textContent = subtitle || (st.isDemo ? 'Demo Stop' : 'GTFS Stop');

  const coords = document.createElement('div');
  coords.style.fontSize = '10px';
  coords.style.color = 'var(--text-secondary)';
  coords.style.fontFamily = "'JetBrains Mono', monospace";
  coords.style.marginTop = '4px';
  coords.textContent = `${st.stop_lat.toFixed(4)}, ${st.stop_lon.toFixed(4)}`;

  wrap.append(title, sub, coords);
  return wrap;
}

function createVehiclePopupElement(v: LiveVehicleObservation): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '185px';

  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';
  header.style.gap = '6px';

  const title = document.createElement('div');
  title.style.fontWeight = '800';
  title.style.fontSize = '13px';
  title.style.color = 'var(--text-primary)';
  title.textContent = v.routeShortName ? `${v.routeShortName} • ${v.vehicleId}` : v.vehicleId;

  const badge = document.createElement('span');
  badge.style.fontSize = '9px';
  badge.style.fontWeight = '800';
  badge.style.padding = '2px 6px';
  badge.style.borderRadius = '9999px';
  badge.style.color = v.trackingStatus === 'LIVE' ? '#10B981' : '#F59E0B';
  badge.style.background =
    v.trackingStatus === 'LIVE' ? 'rgba(16,185,129,0.15)' : 'rgba(245,158,11,0.15)';
  badge.textContent = v.trackingStatus;
  header.append(title, badge);

  const meta = document.createElement('div');
  meta.style.fontSize = '11px';
  meta.style.color = 'var(--text-secondary)';
  meta.style.marginTop = '4px';
  meta.textContent = `Updated ${formatFreshness(v.freshnessSec)}${
    typeof v.speedMps === 'number' ? ` • ${(v.speedMps * 3.6).toFixed(0)} km/h` : ''
  }`;

  wrap.append(header, meta);

  if (v.nextStopName) {
    const next = document.createElement('div');
    next.style.fontSize = '11px';
    next.style.color = 'var(--text-primary)';
    next.style.marginTop = '4px';
    next.textContent = `Next: ${v.nextStopName}`;
    wrap.append(next);
  }
  return wrap;
}

function createSimVehiclePopupElement(v: SimVehiclePosition): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '205px';

  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';
  header.style.gap = '6px';

  const title = document.createElement('div');
  title.style.fontWeight = '800';
  title.style.fontSize = '13px';
  title.style.color = 'var(--text-primary)';
  title.textContent = `Service no. ${v.serviceNo}`;

  const badge = document.createElement('span');
  badge.style.fontSize = '9px';
  badge.style.fontWeight = '800';
  badge.style.padding = '2px 6px';
  badge.style.borderRadius = '9999px';
  badge.style.color = '#6D28D9';
  badge.style.background = 'rgba(109,40,217,0.14)';
  badge.textContent = 'SIMULATED';
  header.append(title, badge);

  const cat = document.createElement('div');
  cat.style.fontSize = '11px';
  cat.style.fontWeight = '700';
  cat.style.color = SIM_TYPE_META[v.type].color;
  cat.style.marginTop = '3px';
  cat.textContent = `${v.typeLabel} • Route ${v.route_no}`;

  const dir = document.createElement('div');
  dir.style.fontSize = '11px';
  dir.style.color = 'var(--text-primary)';
  dir.style.marginTop = '3px';
  dir.textContent = `${v.from} → ${v.to} (${v.depart} – ${v.arrive})`;

  const next = document.createElement('div');
  next.style.fontSize = '11px';
  next.style.color = 'var(--text-secondary)';
  next.style.marginTop = '3px';
  next.textContent = `Next: ${v.nextStop} (~${v.minutesToNext} min scheduled)`;

  const note = document.createElement('div');
  note.style.fontSize = '10px';
  note.style.color = '#6D28D9';
  note.style.marginTop = '6px';
  note.style.paddingTop = '4px';
  note.style.borderTop = '1px solid var(--border-color)';
  note.textContent = SIM_DISCLAIMER;

  wrap.append(header, cat, dir, next, note);
  return wrap;
}

export function IndiaBusMap({
  center = [22.5937, 78.9629],
  zoom = 5,
  heightClass = 'h-[480px]',
  dataset,
  routes = NO_ROUTES,
  stops = NO_STOPS,
  liveVehicles = NO_VEHICLES,
  simVehicles = NO_SIM_VEHICLES,
  selectedSimBusNo = null,
  highlightedSimPath = null,
  highlightedSimStops = null,
  highlightedSimColor = null,
  simSearchMarkers = null,
  selectedRouteId = null,
  selectedVehicleId = null,
  highlightedJourney = null,
  userLocation = null,
  radiusMeters = null,
  showRoutes = true,
  showStops = true,
  showLiveVehicles = true,
  tileLayerMode = 'auto',
  onSelectStop = null,
  onSelectVehicle = null,
  onSelectSimVehicle = null,
  onSelectRoute = null,
  onViewportChange = null,
  mapApiRef = null,
}: IndiaBusMapProps) {
  const { isDark } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const lastFitJourneyIdRef = useRef<string | null>(null);
  const lastFitSimBusRef = useRef<string | null>(null);
  const [currentZoom, setCurrentZoom] = useState<number>(zoom);

  const onSelectStopRef = useRef(onSelectStop);
  const onSelectVehicleRef = useRef(onSelectVehicle);
  const onSelectSimVehicleRef = useRef(onSelectSimVehicle);
  const onSelectRouteRef = useRef(onSelectRoute);
  const onViewportChangeRef = useRef(onViewportChange);

  useEffect(() => {
    onSelectStopRef.current = onSelectStop;
    onSelectVehicleRef.current = onSelectVehicle;
    onSelectSimVehicleRef.current = onSelectSimVehicle;
    onSelectRouteRef.current = onSelectRoute;
    onViewportChangeRef.current = onViewportChange;
  }, [onSelectStop, onSelectVehicle, onSelectSimVehicle, onSelectRoute, onViewportChange]);

  // Initialize Leaflet map once with preferCanvas for high-density fleets & stops
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const container = containerRef.current;

    const map = L.map(container, {
      center,
      zoom,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
    });
    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layersGroupRef.current = group;
    if (mapApiRef) mapApiRef.current = map;

    const emitViewport = () => {
      const b = map.getBounds();
      const z = map.getZoom();
      setCurrentZoom(z);
      onViewportChangeRef.current?.(
        {
          minLat: b.getSouth(),
          minLng: b.getWest(),
          maxLat: b.getNorth(),
          maxLng: b.getEast(),
        },
        z
      );
    };

    map.on('moveend', emitViewport);
    map.on('zoomend', emitViewport);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        window.requestAnimationFrame(() => {
          mapRef.current?.invalidateSize({ pan: false, animate: false });
        });
      });
      resizeObserver.observe(container);
    }

    // Emit initial viewport once laid out
    let disposed = false;
    const initTimer = window.setTimeout(() => {
      if (!disposed) emitViewport();
    }, 120);

    return () => {
      disposed = true;
      window.clearTimeout(initTimer);
      resizeObserver?.disconnect();
      map.off('moveend', emitViewport);
      map.off('zoomend', emitViewport);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layersGroupRef.current = null;
      if (mapApiRef) mapApiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Adaptive dark / light base tiles using free OpenStreetMap tiles (no API key required)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) map.removeLayer(tileLayerRef.current);

    const effectiveMode = tileLayerMode === 'auto' ? (isDark ? 'dark' : 'osm') : tileLayerMode;
    const url = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

    const className =
      effectiveMode === 'dark'
        ? 'indiabus-tiles-dark'
        : effectiveMode === 'positron'
        ? 'indiabus-tiles-muted'
        : 'indiabus-tiles-osm';

    tileLayerRef.current = L.tileLayer(url, { attribution, maxZoom: 19, className }).addTo(map);
  }, [tileLayerMode, isDark]);

  // Move map camera when explicit target center/zoom prop changes
  const centerLat = center[0];
  const centerLng = center[1];
  useEffect(() => {
    if (!mapRef.current || highlightedJourney) return;
    mapRef.current.setView([centerLat, centerLng], zoom, { animate: true });
    setCurrentZoom(zoom);
  }, [centerLat, centerLng, zoom, highlightedJourney]);

  // Render overlays: corridors, journeys, stops (clustered), live vehicles (clustered), user location
  useEffect(() => {
    const group = layersGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    const stopsMap = new Map(dataset.stops.map((s) => [s.stop_id, s]));

    // 1. Route corridors
    if (showRoutes && !highlightedJourney) {
      routes.forEach((rt) => {
        let latlngs: LatLngTuple[] = [];
        if (rt.shapeCoords && rt.shapeCoords.length >= 2) {
          latlngs = rt.shapeCoords;
        } else {
          const trip = dataset.trips.find((t) => t.route_id === rt.route_id);
          if (trip) {
            if (trip.shape_id && dataset.shapes[trip.shape_id]?.length >= 2) {
              latlngs = dataset.shapes[trip.shape_id];
            } else {
              const tripSts = dataset.stopTimes
                .filter((st) => st.trip_id === trip.trip_id)
                .sort((a, b) => a.stop_sequence - b.stop_sequence);
              latlngs = tripSts
                .map((st) => stopsMap.get(st.stop_id))
                .filter((s): s is GtfsStop => Boolean(s))
                .map((s) => [s.stop_lat, s.stop_lon]);
            }
          }
        }
        if (latlngs.length < 2) return;
        const isSelected = selectedRouteId === rt.route_id;
        const poly = L.polyline(latlngs, {
          color: rt.route_color || (isDark ? '#3B82F6' : '#2563EB'),
          weight: isSelected ? 6 : 3.5,
          opacity: selectedRouteId ? (isSelected ? 0.96 : 0.25) : 0.78,
          lineJoin: 'round',
        })
          .bindPopup(createRoutePopupElement(rt, latlngs.length))
          .addTo(group);
        poly.on('click', () => onSelectRouteRef.current?.(rt));
      });
    }

    // 2. Highlighted RAPTOR journey
    if (highlightedJourney) {
      const boundsPoints: LatLngTuple[] = [];
      highlightedJourney.legs.forEach((leg) => {
        if (leg.type === 'BUS') {
          const pts: LatLngTuple[] = leg.stopIds
            .map((sid) => stopsMap.get(sid))
            .filter((s): s is GtfsStop => Boolean(s))
            .map((s) => [s.stop_lat, s.stop_lon]);
          pts.forEach((p) => boundsPoints.push(p));

          L.polyline(pts, {
            color: leg.route.route_color || (isDark ? '#3B82F6' : '#2563EB'),
            weight: 6,
            opacity: 0.95,
          }).addTo(group);

          leg.stopIds.forEach((sid, idx) => {
            const st = stopsMap.get(sid);
            if (!st) return;
            const isEnd = idx === 0 || idx === leg.stopIds.length - 1;
            L.circleMarker([st.stop_lat, st.stop_lon], {
              radius: isEnd ? 7 : 4.5,
              color: isDark ? '#0B1220' : '#FFFFFF',
              weight: 2,
              fillColor: isEnd ? (isDark ? '#3B82F6' : '#2563EB') : leg.route.route_color,
              fillOpacity: 1,
            })
              .bindPopup(createStopPopupElement(st, `Route ${leg.route.route_short_name}`))
              .addTo(group);
          });
        } else {
          const pts: LatLngTuple[] = [
            [leg.fromStop.stop_lat, leg.fromStop.stop_lon],
            [leg.toStop.stop_lat, leg.toStop.stop_lon],
          ];
          pts.forEach((p) => boundsPoints.push(p));
          L.polyline(pts, {
            color: isDark ? '#9CA3AF' : '#334155',
            weight: 4,
            dashArray: '6, 8',
            opacity: 0.9,
          }).addTo(group);
        }
      });

      if (boundsPoints.length >= 2 && lastFitJourneyIdRef.current !== highlightedJourney.id) {
        lastFitJourneyIdRef.current = highlightedJourney.id;
        map.fitBounds(boundsPoints, { padding: [45, 45] });
      }
    } else {
      lastFitJourneyIdRef.current = null;
    }

    // 3. Bus stops (clustered automatically when dense at low zoom)
    if (showStops && !highlightedJourney && stops.length > 0) {
      const stopItems = stops.map((st) => ({ ...st, lat: st.stop_lat, lng: st.stop_lon }));
      const clusters = clusterPoints(stopItems, currentZoom, 13);

      clusters.forEach((c) => {
        if (c.count === 1) {
          const st = c.items[0];
          const marker = L.circleMarker([st.stop_lat, st.stop_lon], {
            radius: 4.5,
            color: isDark ? '#0B1220' : '#FFFFFF',
            weight: 1.5,
            fillColor: isDark ? '#60A5FA' : '#2563EB',
            fillOpacity: 0.92,
          }).addTo(group);
          marker.bindPopup(createStopPopupElement(st));
          marker.on('click', () => onSelectStopRef.current?.(st));
        } else {
          const cm = L.circleMarker([c.lat, c.lng], {
            radius: Math.min(14, 6 + Math.log2(c.count) * 1.5),
            color: isDark ? '#1E3A8A' : '#FFFFFF',
            weight: 1.5,
            fillColor: isDark ? '#3B82F6' : '#2563EB',
            fillOpacity: 0.5,
          }).addTo(group);
          const pop = document.createElement('div');
          pop.style.fontSize = '11px';
          pop.style.fontWeight = '700';
          pop.textContent = `${c.count} bus stops (click to zoom)`;
          cm.bindPopup(pop);
          cm.on('click', () => map.setView([c.lat, c.lng], Math.min(15, currentZoom + 2)));
        }
      });
    }

    // 4. Verified GTFS-Realtime vehicle observations (never synthetic)
    if (showLiveVehicles && liveVehicles.length > 0) {
      // Render cluster circles at wide zoom for dense fleets (matches clusterPoints threshold)
      const useClusters = currentZoom < 12 && liveVehicles.length > 60;
      const groups = useClusters
        ? clusterPoints(liveVehicles, currentZoom, 12)
        : liveVehicles.map((v) => ({ lat: v.lat, lng: v.lng, count: 1, items: [v] }));

      groups.forEach((g) => {
        if (g.count > 1) {
          const hasLive = g.items.some((v) => v.trackingStatus === 'LIVE');
          const bg = hasLive ? '#059669' : '#D97706';
          const icon = L.divIcon({
            className: 'indiabus-marker-wrap',
            html: `<div style="background:${bg};color:#fff;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;min-width:28px;height:28px;padding:0 7px;border-radius:9999px;border:2px solid ${isDark ? '#0B1220' : '#FFFFFF'};box-shadow:0 3px 10px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);">${g.count}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          });
          const marker = L.marker([g.lat, g.lng], { icon }).addTo(group);
          marker.on('click', () => map.setView([g.lat, g.lng], Math.min(14, currentZoom + 2)));
          return;
        }

        const v = g.items[0];
        const isSelected = selectedVehicleId === v.vehicleId;
        const fill =
          isSelected ? '#2563EB' : v.trackingStatus === 'LIVE' ? '#10B981' : '#F59E0B';
        const showDetailedLabel = isSelected || currentZoom >= 13 || liveVehicles.length <= 80;

        if (!showDetailedLabel) {
          const dot = L.circleMarker([v.lat, v.lng], {
            radius: 5,
            color: isDark ? '#0B1220' : '#FFFFFF',
            weight: 1.5,
            fillColor: fill,
            fillOpacity: 0.95,
          }).addTo(group);
          dot.bindPopup(createVehiclePopupElement(v));
          dot.on('click', () => onSelectVehicleRef.current?.(v));
        } else {
          const label = v.routeShortName || v.routeNumber || v.vehicleId.slice(-6);
          const arrow =
            typeof v.bearing === 'number'
              ? `<span style="display:inline-block;margin-left:3px;transform:rotate(${Math.round(v.bearing)}deg);font-size:9px;line-height:1;">▲</span>`
              : '';
          const scale = isSelected ? 'scale(1.15)' : 'scale(1)';
          const ring = isSelected ? 'box-shadow:0 0 0 3px rgba(59,130,246,0.45),0 4px 12px rgba(0,0,0,0.35);' : 'box-shadow:0 2px 8px rgba(0,0,0,0.28);';

          const icon = L.divIcon({
            className: 'indiabus-marker-wrap',
            html: `<div style="background:${fill};color:#fff;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;padding:3px 7px;border-radius:9999px;border:2px solid ${isDark ? '#0B1220' : '#FFFFFF'};${ring}white-space:nowrap;display:inline-flex;align-items:center;transform:translate(-50%,-50%) ${scale};">${escapeHtml(
              label
            )}${arrow}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          });

          const marker = L.marker([v.lat, v.lng], { icon }).addTo(group);
          marker.bindPopup(createVehiclePopupElement(v));
          marker.on('click', () => onSelectVehicleRef.current?.(v));
        }
      });
    }

    // 5. User location & radius
    if (userLocation) {
      const locPopup = document.createElement('div');
      locPopup.style.fontWeight = '700';
      locPopup.style.fontSize = '12px';
      locPopup.style.color = 'var(--text-primary)';
      locPopup.textContent = userLocation.label;

      L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: isDark ? '#3B82F6' : '#2563EB',
        fillOpacity: 1,
      })
        .bindPopup(locPopup)
        .addTo(group);

      if (radiusMeters) {
        L.circle([userLocation.lat, userLocation.lng], {
          radius: radiusMeters,
          color: isDark ? '#3B82F6' : '#2563EB',
          weight: 2,
          fillColor: isDark ? '#3B82F6' : '#2563EB',
          fillOpacity: 0.08,
          dashArray: '6, 6',
        }).addTo(group);
      }
    }

    // 6. Isolated Kanpur sample timetable simulation (never mixed with GTFS-RT liveVehicles)
    if (highlightedSimPath && highlightedSimPath.length >= 2) {
      // Thick white contrast casing under the colored route line for readability on light & dark tiles
      L.polyline(highlightedSimPath, {
        color: isDark ? '#0F172A' : '#FFFFFF',
        weight: 10,
        opacity: 0.92,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(group);
      L.polyline(highlightedSimPath, {
        color: highlightedSimColor || '#6D28D9',
        weight: 5,
        opacity: 0.95,
        dashArray: '10, 6',
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(group);

      if (highlightedSimStops && highlightedSimStops.length > 0) {
        highlightedSimStops.forEach((st, idx) => {
          const isEnd = idx === 0 || idx === highlightedSimStops.length - 1;
          const isNext = st.state === 'next';
          const cm = L.circleMarker([st.lat, st.lon], {
            radius: isEnd ? 6.5 : st.isMajorCity || isNext ? 5.5 : 4,
            color: isDark ? '#0B1220' : '#FFFFFF',
            weight: 2,
            fillColor: isEnd
              ? '#6D28D9'
              : isNext
              ? '#F59E0B'
              : st.state === 'passed'
              ? '#94A3B8'
              : highlightedSimColor || '#6D28D9',
            fillOpacity: 1,
          }).addTo(group);
          const pop = document.createElement('div');
          pop.style.fontSize = '11px';
          pop.style.fontWeight = st.isMajorCity || isEnd ? '800' : '600';
          pop.style.color = 'var(--text-primary)';
          pop.textContent = `${st.name} • ${st.scheduledTime} IST (sample)`;
          cm.bindPopup(pop);

          const matchesFrom =
            simSearchMarkers?.from &&
            Math.abs(simSearchMarkers.from.lat - st.lat) < 0.02 &&
            Math.abs(simSearchMarkers.from.lng - st.lon) < 0.02;
          const matchesTo =
            simSearchMarkers?.to &&
            Math.abs(simSearchMarkers.to.lat - st.lat) < 0.02 &&
            Math.abs(simSearchMarkers.to.lng - st.lon) < 0.02;

          if ((isEnd || st.isMajorCity) && !matchesFrom && !matchesTo) {
            cm.bindTooltip(st.name, {
              permanent: true,
              direction: idx % 2 === 0 ? 'top' : 'bottom',
              offset: [0, idx % 2 === 0 ? -6 : 6],
              className: 'indiabus-sim-label',
            });
          }
        });
      }

      if (selectedSimBusNo && lastFitSimBusRef.current !== selectedSimBusNo) {
        lastFitSimBusRef.current = selectedSimBusNo;
        map.fitBounds(highlightedSimPath, { padding: [50, 50], maxZoom: 10 });
      }
    } else if (!selectedSimBusNo) {
      lastFitSimBusRef.current = null;
    }

    if (simVehicles.length > 0) {
      simVehicles.forEach((v) => {
        const isSelected = selectedSimBusNo === v.serviceNo;
        const size = isSelected ? 30 : currentZoom >= 9 ? 24 : 20;
        const svg = getSimBusSvgMarkup(v.type, size, isSelected);
        const wrapStyle = isSelected
          ? `filter:drop-shadow(0 0 6px ${SIM_TYPE_META[v.type].color});transform:translate(-50%,-50%) scale(1.1);`
          : `filter:drop-shadow(0 1px 3px rgba(0,0,0,0.45));transform:translate(-50%,-50%);`;
        const icon = L.divIcon({
          className: 'indiabus-sim-marker',
          html: `<div style="line-height:0;${wrapStyle}">${svg}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        const marker = L.marker([v.lat, v.lng], {
          icon,
          zIndexOffset: isSelected ? 1000 : v.type === 'J' ? 200 : v.type === 'G' ? 100 : 50,
        }).addTo(group);
        marker.bindPopup(createSimVehiclePopupElement(v));
        marker.on('click', () => onSelectSimVehicleRef.current?.(v));
      });
    }

    if (simSearchMarkers?.from) {
      const f = simSearchMarkers.from;
      const pop = document.createElement('div');
      pop.style.fontSize = '12px';
      pop.style.fontWeight = '700';
      pop.textContent = `From: ${f.label}`;
      L.circleMarker([f.lat, f.lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#16A34A',
        fillOpacity: 1,
      })
        .bindPopup(pop)
        .bindTooltip(`From: ${f.label}`, {
          permanent: true,
          direction: 'left',
          offset: [-10, 0],
          className: 'indiabus-sim-label',
        })
        .addTo(group);
    }

    if (simSearchMarkers?.to) {
      const t = simSearchMarkers.to;
      const pop = document.createElement('div');
      pop.style.fontSize = '12px';
      pop.style.fontWeight = '700';
      pop.textContent = `To: ${t.label}`;
      L.circleMarker([t.lat, t.lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#2563EB',
        fillOpacity: 1,
      })
        .bindPopup(pop)
        .bindTooltip(`To: ${t.label}`, {
          permanent: true,
          direction: 'right',
          offset: [10, 0],
          className: 'indiabus-sim-label',
        })
        .addTo(group);
    }
  }, [
    dataset,
    routes,
    stops,
    liveVehicles,
    simVehicles,
    selectedSimBusNo,
    highlightedSimPath,
    highlightedSimStops,
    highlightedSimColor,
    simSearchMarkers,
    selectedRouteId,
    selectedVehicleId,
    highlightedJourney,
    userLocation,
    radiusMeters,
    showRoutes,
    showStops,
    showLiveVehicles,
    currentZoom,
    isDark,
  ]);

  return (
    <div className={`relative w-full ${heightClass} surface-card p-2 overflow-hidden`}>
      <div className="w-full h-full rounded-[12px] overflow-hidden relative">
        <div ref={containerRef} className="w-full h-full" aria-label="Interactive IndiaBus map" />
      </div>
    </div>
  );
}

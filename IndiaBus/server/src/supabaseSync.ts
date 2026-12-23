import type { BusFeedCatalogEntry } from './catalog.js';
import type { CityGtfsCache } from './gtfsStore.js';
import type { DecodedServiceAlert, DecodedTripUpdate, DecodedVehicle } from './realtime.js';

export interface SupabaseConfigStatus {
  configured: boolean;
  enabled: boolean;
}

function getSupabaseEnv() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '') || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  const enabled = process.env.ENABLE_SUPABASE_SYNC === 'true';
  return { url, serviceKey, configured: Boolean(url && serviceKey), enabled };
}

export function getSupabaseStatus(): SupabaseConfigStatus {
  const env = getSupabaseEnv();
  return { configured: env.configured, enabled: env.configured && env.enabled };
}

async function upsertRows(table: string, rows: Record<string, unknown>[], onConflict?: string): Promise<void> {
  const env = getSupabaseEnv();
  if (!env.configured || !env.enabled || rows.length === 0) return;

  const chunkSize = 250;
  const qs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const res = await fetch(`${env.url}/rest/v1/${table}${qs}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.serviceKey,
        Authorization: `Bearer ${env.serviceKey}`,
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(chunk),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`Supabase upsert into "${table}" failed (HTTP ${res.status})`);
    }
  }
}

/** Optional server-side persistence of feed metadata + static summary to Supabase. */
export async function syncStaticFeedToSupabase(
  entry: BusFeedCatalogEntry,
  cache: CityGtfsCache
): Promise<boolean> {
  const status = getSupabaseStatus();
  if (!status.enabled) return false;

  await upsertRows(
    'feed_metadata',
    [
      {
        id: entry.id,
        name: entry.name,
        state: entry.state,
        modes: entry.modes,
        agencies: entry.agencies,
        source_name: entry.source,
        source_url: entry.sourceUrl || null,
        license: entry.license,
        static_zip_url: entry.zipUrl,
        mirror_zip_url: entry.mirrorUrl || null,
        rt_vehicle_positions_url: entry.liveFeedUrl || null,
        rt_trip_updates_url: entry.tripUpdatesUrl || null,
        rt_service_alerts_url: entry.serviceAlertsUrl || null,
        rt_status_url: entry.statusUrl || null,
        has_live_feed: entry.hasLiveFeed,
        service_start: entry.serviceStart || null,
        service_end: entry.serviceEnd || null,
        routes_count: cache.routes.length,
        stops_count: cache.stops.length,
        trips_count: cache.totalTripsInFeed,
        last_synced_at: cache.syncedAt,
        last_status: entry.hasLiveFeed ? 'live' : 'scheduled',
        updated_at: new Date().toISOString(),
      },
    ],
    'id'
  );

  // Store stops and routes prefixed with feedId to avoid cross-city ID collisions
  await upsertRows(
    'stops',
    cache.stops.map((s) => ({
      id: `${entry.id}:${s.stop_id}`,
      feed_id: entry.id,
      name: s.stop_name,
      city: entry.name,
      state: entry.state,
      lat: s.stop_lat,
      lng: s.stop_lon,
      location_type: s.location_type ? Number(s.location_type) || 0 : 0,
    })),
    'id'
  );

  await upsertRows(
    'routes',
    cache.routes.map((r) => ({
      id: `${entry.id}:${r.route_id}`,
      feed_id: entry.id,
      short_name: r.route_short_name,
      long_name: r.route_long_name,
      origin: r.origin,
      destination: r.destination,
      distance_km: r.distance_km,
      duration_min: r.duration_min,
      route_type: r.route_type,
      route_color: r.route_color,
      shape: r.shapeCoords.length >= 2 ? r.shapeCoords : null,
      updated_at: new Date().toISOString(),
    })),
    'id'
  );

  return true;
}

/** Optional persistence of live vehicle observations / trip updates / alerts to Supabase. */
export async function syncRealtimeToSupabase(
  feedId: string,
  source: string,
  vehicles: DecodedVehicle[],
  tripUpdates: DecodedTripUpdate[],
  alerts: DecodedServiceAlert[],
  feedTimestampSec: number
): Promise<boolean> {
  const status = getSupabaseStatus();
  if (!status.enabled) return false;

  const feedTsIso = new Date(feedTimestampSec * 1000).toISOString();

  // Guarantee FK target exists without clobbering existing static metadata (name/state/urls)
  const rtStatus = vehicles.some((v) => !v.isStale)
    ? 'live'
    : vehicles.length > 0
    ? 'delayed'
    : 'unavailable';
  const env = getSupabaseEnv();
  const stubRes = await fetch(`${env.url}/rest/v1/feed_metadata?on_conflict=id`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.serviceKey,
      Authorization: `Bearer ${env.serviceKey}`,
      Prefer: 'resolution=ignore-duplicates,return=minimal',
    },
    body: JSON.stringify([
      {
        id: feedId,
        name: feedId,
        state: 'India',
        has_live_feed: true,
        last_status: rtStatus,
      },
    ]),
    signal: AbortSignal.timeout(15000),
  });
  if (!stubRes.ok) {
    throw new Error(`Supabase feed_metadata stub insert failed (HTTP ${stubRes.status})`);
  }
  const patchRes = await fetch(
    `${env.url}/rest/v1/feed_metadata?id=eq.${encodeURIComponent(feedId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.serviceKey,
        Authorization: `Bearer ${env.serviceKey}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        has_live_feed: true,
        last_rt_feed_at: feedTsIso,
        last_rt_vehicle_count: vehicles.length,
        last_status: rtStatus,
        updated_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!patchRes.ok) {
    throw new Error(`Supabase feed_metadata RT patch failed (HTTP ${patchRes.status})`);
  }

  if (vehicles.length > 0) {
    const seenRegs = new Set<string>();
    const busRows = vehicles.map((v) => {
      let regNo: string | null = v.licensePlate ? `${feedId}:${v.licensePlate}` : null;
      if (regNo && seenRegs.has(regNo)) {
        regNo = null;
      } else if (regNo) {
        seenRegs.add(regNo);
      }
      return {
        id: `${feedId}:${v.vehicleId}`,
        registration_no: regNo,
        route_id: null,
        status: v.isStale ? 'unknown' : 'active',
      };
    });
    await upsertRows('buses', busRows, 'id');

    await upsertRows(
      'live_locations',
      vehicles.map((v) => ({
        bus_id: `${feedId}:${v.vehicleId}`,
        feed_id: feedId,
        trip_id: v.tripId || null,
        route_id: v.routeId || null,
        lat: v.lat,
        lng: v.lng,
        speed_mps: v.speedMps ?? null,
        heading: v.bearing ?? null,
        current_stop_id: v.currentStopId || null,
        current_stop_sequence: v.currentStopSequence ?? null,
        current_status: v.currentStatus || null,
        occupancy_status: v.occupancyStatus || null,
        congestion_level: v.congestionLevel || null,
        gps_at: new Date(v.sourceTimestamp * 1000).toISOString(),
        source,
        received_at: new Date().toISOString(),
      })),
      'bus_id'
    );
  }

  if (tripUpdates.length > 0) {
    const dedupedTu = new Map<string, DecodedTripUpdate>();
    for (const tu of tripUpdates) {
      if (tu.tripId) dedupedTu.set(tu.tripId, tu);
    }
    await upsertRows(
      'trip_updates',
      Array.from(dedupedTu.values()).map((tu) => ({
        id: `${feedId}:${tu.tripId}`,
        feed_id: feedId,
        trip_id: tu.tripId!,
        route_id: tu.routeId || null,
        vehicle_id: tu.vehicleId || null,
        start_date: tu.startDate || null,
        schedule_relationship: tu.scheduleRelationship || 'SCHEDULED',
        delay_sec: tu.delaySec ?? null,
        stop_time_updates: tu.stopTimeUpdates,
        feed_timestamp: feedTsIso,
        updated_at: new Date().toISOString(),
      })),
      'id'
    );
  }

  if (alerts.length > 0) {
    const dedupedAlerts = new Map<string, DecodedServiceAlert>();
    for (const a of alerts) {
      if (a.id) dedupedAlerts.set(a.id, a);
    }
    await upsertRows(
      'service_alerts',
      Array.from(dedupedAlerts.values()).map((a) => ({
        id: `${feedId}:${a.id}`,
        feed_id: feedId,
        alert_id: a.id,
        header_text: a.headerText,
        description_text: a.descriptionText || null,
        url: a.url || null,
        cause: a.cause || null,
        effect: a.effect || null,
        severity_level: a.severityLevel || null,
        active_periods: a.activePeriods,
        informed_entities: a.informedEntities,
        feed_timestamp: feedTsIso,
        updated_at: new Date().toISOString(),
      })),
      'id'
    );
  }

  return true;
}

import {
  DATA_STATUS,
  type GtfsAgency,
  type GtfsCalendar,
  type GtfsCalendarDate,
  type GtfsDataset,
  type GtfsFrequency,
  type GtfsImportPreview,
  type GtfsRoute,
  type GtfsRowRejection,
  type GtfsStop,
  type GtfsStopTime,
  type GtfsTransfer,
  type GtfsTrip,
  type LatLngTuple,
  type RaptorBusLeg,
  type RaptorJourney,
  type RaptorLeg,
  type RaptorWalkLeg,
} from '../types';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function parseCsvRecords(csvText: string): Record<string, string>[] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((c) => c !== '')) rows.push(currentRow);
  }

  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows.slice(1).map((cols) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? '';
    });
    return rec;
  });
}

export function parseGtfsTimeToSec(raw: string): number | null {
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const MAX_BROWSER_ZIP_BYTES = 50 * 1024 * 1024;
const MAX_BROWSER_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;

export async function extractGtfsZip(file: File): Promise<Record<string, string>> {
  if (file.size > MAX_BROWSER_ZIP_BYTES) {
    throw new Error(
      `GTFS ZIP is too large (${Math.round(file.size / 1024 / 1024)} MB) for in-browser parsing (max 50 MB). Use the backend sync pipeline instead.`
    );
  }
  const buf = await file.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const decoder = new TextDecoder('utf-8');
  const files: Record<string, string> = Object.create(null);
  let totalUncompressed = 0;

  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a valid ZIP archive.');
  if (eocd + 20 > bytes.length) throw new Error('Corrupted ZIP end-of-central-directory record.');

  let entry = view.getUint32(eocd + 16, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  for (let n = totalEntries; n > 0; n--) {
    if (entry + 46 > bytes.length) throw new Error('Truncated ZIP central directory.');
    const compression = view.getUint16(entry + 10, true);
    const size = view.getUint32(entry + 20, true);
    const nameLen = view.getUint16(entry + 28, true);
    const extraLen = view.getUint16(entry + 30, true);
    const commentLen = view.getUint16(entry + 32, true);
    const local = view.getUint32(entry + 42, true);
    if (entry + 46 + nameLen > bytes.length) throw new Error('Truncated ZIP entry header.');
    const fullName = decoder.decode(bytes.subarray(entry + 46, entry + 46 + nameLen));
    const name = fullName.split('/').pop() || '';
    entry += 46 + nameLen + extraLen + commentLen;
    if (fullName.startsWith('__MACOSX/') || !name.endsWith('.txt') || size === 0) continue;
    if (local + 30 > bytes.length) throw new Error(`Corrupted local header for ${name}.`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + size > bytes.length) throw new Error(`Truncated payload for ${name}.`);
    const data = bytes.slice(start, start + size);
    let text: string;
    if (compression === 0) {
      totalUncompressed += data.byteLength;
      if (totalUncompressed > MAX_BROWSER_UNCOMPRESSED_BYTES) {
        throw new Error('Decompressed GTFS content exceeds 150 MB browser limit. Use the backend sync pipeline.');
      }
      text = decoder.decode(data);
    } else if (compression === 8 && typeof DecompressionStream !== 'undefined') {
      const reader = new Blob([data])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'))
        .getReader();
      const chunks: Uint8Array[] = [];
      let entryBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            entryBytes += value.byteLength;
            totalUncompressed += value.byteLength;
            if (totalUncompressed > MAX_BROWSER_UNCOMPRESSED_BYTES) {
              await reader.cancel();
              throw new Error('Decompressed GTFS content exceeds 150 MB browser limit. Use the backend sync pipeline.');
            }
            chunks.push(value);
          }
        }
      } finally {
        reader.releaseLock();
      }
      const combined = new Uint8Array(entryBytes);
      let off = 0;
      for (const c of chunks) {
        combined.set(c, off);
        off += c.byteLength;
      }
      text = decoder.decode(combined);
    } else throw new Error(`Unsupported compression in ${name}.`);
    files[name] = text;
  }

  return files;
}

export function mergeCityDataset(old: GtfsDataset, next: GtfsDataset, cityId: string): GtfsDataset {
  const id = (v: string) => `${cityId}:${v}`;
  const oldRoutes = new Set(old.routes.filter((x) => x.cityId === cityId).map((x) => x.route_id));
  const oldTripList = old.trips.filter((x) => oldRoutes.has(x.route_id));
  const oldTrips = new Set(oldTripList.map((x) => x.trip_id));
  const oldStops = new Set(old.stops.filter((x) => x.cityId === cityId).map((x) => x.stop_id));
  const oldServices = new Set(oldTripList.map((x) => x.service_id));
  const oldAgencies = new Set(old.routes.filter((x) => x.cityId === cityId).map((x) => x.agency_id));
  const shapes = Object.fromEntries(Object.entries(old.shapes).filter(([k]) => !k.startsWith(`${cityId}:`)));
  Object.entries(next.shapes).forEach(([k, v]) => {
    shapes[id(k)] = v;
  });
  return {
    agencies: [
      ...old.agencies.filter((x) => !oldAgencies.has(x.agency_id)),
      ...next.agencies.map((x) => ({ ...x, agency_id: id(x.agency_id) })),
    ],
    stops: [
      ...old.stops.filter((x) => !oldStops.has(x.stop_id)),
      ...next.stops.map((x) => ({ ...x, stop_id: id(x.stop_id) })),
    ],
    routes: [
      ...old.routes.filter((x) => !oldRoutes.has(x.route_id)),
      ...next.routes.map((x) => ({
        ...x,
        route_id: id(x.route_id),
        agency_id: x.agency_id ? id(x.agency_id) : undefined,
      })),
    ],
    trips: [
      ...old.trips.filter((x) => !oldTrips.has(x.trip_id)),
      ...next.trips.map((x) => ({
        ...x,
        trip_id: id(x.trip_id),
        route_id: id(x.route_id),
        service_id: id(x.service_id),
        shape_id: x.shape_id ? id(x.shape_id) : undefined,
      })),
    ],
    shapes,
    stopTimes: old.stopTimes
      .filter((x) => !oldTrips.has(x.trip_id))
      .concat(next.stopTimes.map((x) => ({ ...x, trip_id: id(x.trip_id), stop_id: id(x.stop_id) }))),
    calendars: [
      ...old.calendars.filter((x) => !oldServices.has(x.service_id)),
      ...next.calendars.map((x) => ({ ...x, service_id: id(x.service_id) })),
    ],
    calendarDates: [
      ...old.calendarDates.filter((x) => !oldServices.has(x.service_id)),
      ...next.calendarDates.map((x) => ({ ...x, service_id: id(x.service_id) })),
    ],
    transfers: [
      ...old.transfers.filter((x) => !oldStops.has(x.from_stop_id)),
      ...next.transfers.map((x) => ({
        ...x,
        from_stop_id: id(x.from_stop_id),
        to_stop_id: id(x.to_stop_id),
      })),
    ],
    frequencies: [
      ...old.frequencies.filter((x) => !oldTrips.has(x.trip_id)),
      ...next.frequencies.map((x) => ({ ...x, trip_id: id(x.trip_id) })),
    ],
  };
}

export function parseAndValidateGtfs(
  files: Record<string, string>,
  cityId: string,
  defaultOperator: string
): GtfsImportPreview {
  const rejections: GtfsRowRejection[] = [];
  const warnings: string[] = [];

  for (const rf of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
    if (!files[rf]?.trim()) {
      rejections.push({ file: rf, row: 0, reason: `Missing required GTFS file: ${rf}` });
    }
  }

  const agencies: GtfsAgency[] = [];
  const agencyMap = new Map<string, GtfsAgency>();
  if (files['agency.txt']) {
    parseCsvRecords(files['agency.txt']).forEach((r, idx) => {
      if (!r.agency_name || !r.agency_url || !r.agency_timezone) {
        rejections.push({ file: 'agency.txt', row: idx + 2, reason: 'Missing required agency columns' });
        return;
      }
      const id = r.agency_id || 'default';
      if (agencyMap.has(id)) {
        rejections.push({ file: 'agency.txt', row: idx + 2, reason: `Duplicate agency_id: ${id}` });
        return;
      }
      const agency: GtfsAgency = {
        agency_id: id,
        agency_name: r.agency_name,
        agency_url: r.agency_url,
        agency_timezone: r.agency_timezone,
      };
      agencyMap.set(id, agency);
      agencies.push(agency);
    });
  }

  const stops: GtfsStop[] = [];
  const stopIds = new Set<string>();
  if (files['stops.txt']) {
    parseCsvRecords(files['stops.txt']).forEach((r, idx) => {
      const lat = r.stop_lat ? Number(r.stop_lat) : NaN;
      const lon = r.stop_lon ? Number(r.stop_lon) : NaN;
      if (!r.stop_id || !r.stop_name) {
        rejections.push({ file: 'stops.txt', row: idx + 2, reason: 'Missing stop_id or stop_name' });
        return;
      }
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180 ||
        (Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001)
      ) {
        rejections.push({
          file: 'stops.txt',
          row: idx + 2,
          reason: `Invalid coordinates (${r.stop_lat}, ${r.stop_lon})`,
        });
        return;
      }
      if (stopIds.has(r.stop_id)) {
        rejections.push({ file: 'stops.txt', row: idx + 2, reason: `Duplicate stop_id: ${r.stop_id}` });
        return;
      }
      stopIds.add(r.stop_id);
      stops.push({
        stop_id: r.stop_id,
        stop_name: r.stop_name,
        stop_lat: lat,
        stop_lon: lon,
        cityId,
        location_type: r.location_type || undefined,
      });
    });
  }

  const routes: GtfsRoute[] = [];
  const routeIds = new Set<string>();
  let skippedNonBus = 0;
  if (files['routes.txt']) {
    parseCsvRecords(files['routes.txt']).forEach((r, idx) => {
      if (!r.route_id || (!r.route_short_name && !r.route_long_name)) {
        rejections.push({ file: 'routes.txt', row: idx + 2, reason: 'Missing route_id or route name' });
        return;
      }
      if (routeIds.has(r.route_id)) {
        rejections.push({ file: 'routes.txt', row: idx + 2, reason: `Duplicate route_id: ${r.route_id}` });
        return;
      }
      const rt = r.route_type ? Number(r.route_type) : 3;
      if (rt !== 3 && !(rt >= 700 && rt <= 799)) {
        skippedNonBus++;
        return;
      }
      routeIds.add(r.route_id);
      const agencyName = r.agency_id ? agencyMap.get(r.agency_id)?.agency_name : undefined;
      const colorRaw = r.route_color?.replace(/^#/, '') || '';
      const validColor = /^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(colorRaw) ? `#${colorRaw}` : '#2563EB';
      routes.push({
        route_id: r.route_id,
        agency_id: r.agency_id || undefined,
        route_short_name: r.route_short_name || r.route_long_name,
        route_long_name: r.route_long_name || r.route_short_name,
        route_type: rt,
        route_color: validColor,
        cityId,
        operator: agencyName || defaultOperator,
        status: DATA_STATUS.SCHEDULED,
        verificationStatus: 'UNVERIFIED',
      });
    });
  }
  if (skippedNonBus > 0) {
    warnings.push(`Skipped ${skippedNonBus} non-bus route(s) (IndiaBus imports bus route_type 3 and 700-799 only).`);
  }

  const calendars: GtfsCalendar[] = [];
  const serviceIds = new Set<string>();
  if (files['calendar.txt']) {
    parseCsvRecords(files['calendar.txt']).forEach((r, idx) => {
      if (!r.service_id || !/^\d{8}$/.test(r.start_date || '') || !/^\d{8}$/.test(r.end_date || '')) {
        rejections.push({ file: 'calendar.txt', row: idx + 2, reason: 'Invalid service_id or date (YYYYMMDD)' });
        return;
      }
      if (serviceIds.has(r.service_id)) {
        rejections.push({ file: 'calendar.txt', row: idx + 2, reason: `Duplicate service_id: ${r.service_id}` });
        return;
      }
      serviceIds.add(r.service_id);
      calendars.push({
        service_id: r.service_id,
        monday: r.monday === '1',
        tuesday: r.tuesday === '1',
        wednesday: r.wednesday === '1',
        thursday: r.thursday === '1',
        friday: r.friday === '1',
        saturday: r.saturday === '1',
        sunday: r.sunday === '1',
        start_date: r.start_date,
        end_date: r.end_date,
      });
    });
  }

  const calendarDates: GtfsCalendarDate[] = [];
  if (files['calendar_dates.txt']) {
    parseCsvRecords(files['calendar_dates.txt']).forEach((r, idx) => {
      const ex = Number(r.exception_type);
      if (!r.service_id || !/^\d{8}$/.test(r.date || '') || (ex !== 1 && ex !== 2)) {
        rejections.push({ file: 'calendar_dates.txt', row: idx + 2, reason: 'Invalid calendar_dates row' });
        return;
      }
      serviceIds.add(r.service_id);
      calendarDates.push({ service_id: r.service_id, date: r.date, exception_type: ex as 1 | 2 });
    });
  }

  if (serviceIds.size === 0) {
    warnings.push('No valid service calendars found in calendar.txt or calendar_dates.txt.');
  }

  const trips: GtfsTrip[] = [];
  const tripIds = new Set<string>();
  if (files['trips.txt']) {
    parseCsvRecords(files['trips.txt']).forEach((r, idx) => {
      if (!r.trip_id || !r.route_id || !r.service_id) {
        rejections.push({ file: 'trips.txt', row: idx + 2, reason: 'Missing trip_id, route_id, or service_id' });
        return;
      }
      if (!routeIds.has(r.route_id)) {
        rejections.push({
          file: 'trips.txt',
          row: idx + 2,
          reason: `Foreign key error: route_id "${r.route_id}" not found in bus routes`,
        });
        return;
      }
      if (serviceIds.size > 0 && !serviceIds.has(r.service_id)) {
        rejections.push({
          file: 'trips.txt',
          row: idx + 2,
          reason: `Foreign key error: service_id "${r.service_id}" not found`,
        });
        return;
      }
      if (tripIds.has(r.trip_id)) {
        rejections.push({ file: 'trips.txt', row: idx + 2, reason: `Duplicate trip_id: ${r.trip_id}` });
        return;
      }
      tripIds.add(r.trip_id);
      trips.push({
        trip_id: r.trip_id,
        route_id: r.route_id,
        service_id: r.service_id,
        trip_headsign: r.trip_headsign || undefined,
        direction_id: r.direction_id === '0' ? 0 : r.direction_id === '1' ? 1 : undefined,
        shape_id: r.shape_id || undefined,
      });
    });
  }

  const rawStopTimesByTrip = new Map<string, (GtfsStopTime & { _row: number })[]>();
  if (files['stop_times.txt']) {
    parseCsvRecords(files['stop_times.txt']).forEach((r, idx) => {
      const arrRaw = r.arrival_time || r.departure_time || '';
      const depRaw = r.departure_time || r.arrival_time || '';
      const arrSec = arrRaw ? parseGtfsTimeToSec(arrRaw) : NaN;
      const depSec = depRaw ? parseGtfsTimeToSec(depRaw) : NaN;
      const seq = Number(r.stop_sequence);

      if (!r.trip_id || !r.stop_id || arrSec === null || depSec === null || !Number.isInteger(seq) || seq < 0) {
        rejections.push({
          file: 'stop_times.txt',
          row: idx + 2,
          reason: 'Invalid trip_id, stop_id, time, or stop_sequence',
        });
        return;
      }
      if (!tripIds.has(r.trip_id)) {
        rejections.push({
          file: 'stop_times.txt',
          row: idx + 2,
          reason: `Foreign key error: trip_id "${r.trip_id}" not found`,
        });
        return;
      }
      if (!stopIds.has(r.stop_id)) {
        rejections.push({
          file: 'stop_times.txt',
          row: idx + 2,
          reason: `Foreign key error: stop_id "${r.stop_id}" not found`,
        });
        return;
      }
      if (!Number.isNaN(arrSec) && !Number.isNaN(depSec) && depSec < arrSec) {
        rejections.push({
          file: 'stop_times.txt',
          row: idx + 2,
          reason: 'departure_time is earlier than arrival_time',
        });
        return;
      }

      const list = rawStopTimesByTrip.get(r.trip_id) || [];
      list.push({
        trip_id: r.trip_id,
        stop_id: r.stop_id,
        arrival_sec: arrSec,
        departure_sec: depSec,
        stop_sequence: seq,
        _row: idx + 2,
      });
      rawStopTimesByTrip.set(r.trip_id, list);
    });
  }

  const stopTimes: GtfsStopTime[] = [];
  rawStopTimesByTrip.forEach((list, tid) => {
    list.sort((a, b) => a.stop_sequence - b.stop_sequence);
    let validTrip = true;
    let prev = -1;
    list.forEach((st, i) => {
      if (Number.isNaN(st.arrival_sec)) return;
      for (let j = prev + 1; prev >= 0 && j < i; j++) {
        const t = Math.round(
          list[prev].departure_sec + ((st.arrival_sec - list[prev].departure_sec) * (j - prev)) / (i - prev)
        );
        list[j].arrival_sec = list[j].departure_sec = t;
      }
      prev = i;
    });
    if (list.some((st) => Number.isNaN(st.arrival_sec))) {
      rejections.push({
        file: 'stop_times.txt',
        row: list[0]._row,
        reason: `Trip "${tid}" lacks a time at its first or last stop`,
      });
      return;
    }
    for (let i = 1; i < list.length; i++) {
      if (list[i].stop_sequence === list[i - 1].stop_sequence) {
        rejections.push({
          file: 'stop_times.txt',
          row: list[i]._row,
          reason: `Duplicate stop_sequence ${list[i].stop_sequence} in trip "${tid}"`,
        });
        validTrip = false;
      } else if (list[i].arrival_sec < list[i - 1].departure_sec) {
        rejections.push({
          file: 'stop_times.txt',
          row: list[i]._row,
          reason: `Non-monotonic timetable in trip "${tid}" at stop_sequence ${list[i].stop_sequence}`,
        });
        validTrip = false;
      }
    }
    if (validTrip) {
      list.forEach(({ _row: _, ...st }) => stopTimes.push(st));
    }
  });

  const shapePointsMap = new Map<string, { lat: number; lng: number; seq: number }[]>();
  if (files['shapes.txt']) {
    parseCsvRecords(files['shapes.txt']).forEach((r, idx) => {
      const lat = Number(r.shape_pt_lat);
      const lng = Number(r.shape_pt_lon);
      const seq = Number(r.shape_pt_sequence);
      if (
        !r.shape_id ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        !Number.isInteger(seq)
      ) {
        rejections.push({ file: 'shapes.txt', row: idx + 2, reason: 'Invalid shape point or coordinates' });
        return;
      }
      const pts = shapePointsMap.get(r.shape_id) || [];
      pts.push({ lat, lng, seq });
      shapePointsMap.set(r.shape_id, pts);
    });
  }
  const shapes: Record<string, LatLngTuple[]> = {};
  shapePointsMap.forEach((pts, sid) => {
    pts.sort((a, b) => a.seq - b.seq);
    shapes[sid] = pts.map((p) => [p.lat, p.lng]);
  });

  const transfers: GtfsTransfer[] = [];
  if (files['transfers.txt']) {
    parseCsvRecords(files['transfers.txt']).forEach((r, idx) => {
      const tType = Number(r.transfer_type || 0);
      const minTime = r.min_transfer_time ? Number(r.min_transfer_time) : undefined;
      if (
        !stopIds.has(r.from_stop_id) ||
        !stopIds.has(r.to_stop_id) ||
        !Number.isInteger(tType) ||
        tType < 0 ||
        tType > 3 ||
        (minTime !== undefined && (!Number.isFinite(minTime) || minTime < 0))
      ) {
        rejections.push({ file: 'transfers.txt', row: idx + 2, reason: 'Invalid transfer row or unknown stop_id' });
        return;
      }
      transfers.push({
        from_stop_id: r.from_stop_id,
        to_stop_id: r.to_stop_id,
        transfer_type: tType,
        min_transfer_time: minTime,
      });
    });
  }

  const frequencies: GtfsFrequency[] = [];
  if (files['frequencies.txt']) {
    parseCsvRecords(files['frequencies.txt']).forEach((r, idx) => {
      const startSec = parseGtfsTimeToSec(r.start_time || '');
      const endSec = parseGtfsTimeToSec(r.end_time || '');
      const headway = Number(r.headway_secs);
      if (
        !tripIds.has(r.trip_id) ||
        startSec === null ||
        endSec === null ||
        !Number.isFinite(headway) ||
        headway <= 0
      ) {
        rejections.push({ file: 'frequencies.txt', row: idx + 2, reason: 'Invalid frequency row' });
        return;
      }
      frequencies.push({ trip_id: r.trip_id, start_sec: startSec, end_sec: endSec, headway_secs: headway });
    });
  }

  return {
    dataset: { agencies, stops, routes, trips, stopTimes, calendars, calendarDates, shapes, transfers, frequencies },
    rejections,
    warnings,
    summary: {
      agencies: agencies.length,
      stops: stops.length,
      routes: routes.length,
      trips: trips.length,
      stopTimes: stopTimes.length,
      calendars: calendars.length,
      calendarDates: calendarDates.length,
      shapes: Object.keys(shapes).length,
      transfers: transfers.length,
      frequencies: frequencies.length,
    },
    canCommit: stops.length > 0 && routes.length > 0 && trips.length > 0 && stopTimes.length > 0,
  };
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatSecToHhMm(sec: number): string {
  const totalMin = Math.floor(sec / 60);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  const daySuffix = totalMin >= 1440 ? ' (+1d)' : '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}${daySuffix}`;
}

export function getActiveServiceIds(dataset: GtfsDataset, isoDate: string): Set<string> {
  const yyyymmdd = isoDate.replace(/-/g, '');
  const [y, m, d] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  const dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

  const active = new Set<string>();
  for (const cal of dataset.calendars) {
    if (yyyymmdd >= cal.start_date && yyyymmdd <= cal.end_date && cal[dayKeys[dow]]) {
      active.add(cal.service_id);
    }
  }
  for (const ex of dataset.calendarDates) {
    if (ex.date === yyyymmdd) {
      if (ex.exception_type === 1) active.add(ex.service_id);
      if (ex.exception_type === 2) active.delete(ex.service_id);
    }
  }
  return active;
}

export function planRaptorJourneys(params: {
  dataset: GtfsDataset;
  originStopId: string;
  destStopId: string;
  travelDate: string;
  departSec: number;
  maxTransfers?: number;
  maxWalkMeters?: number;
  minTransferSec?: number;
}): RaptorJourney[] {
  const {
    dataset,
    originStopId,
    destStopId,
    travelDate,
    departSec,
    maxTransfers = 3,
    maxWalkMeters = 800,
    minTransferSec = 180,
  } = params;

  if (!originStopId || !destStopId || originStopId === destStopId) return [];

  const stopsMap = new Map(dataset.stops.map((s) => [s.stop_id, s]));
  const routesMap = new Map(dataset.routes.map((r) => [r.route_id, r]));
  const originStop = stopsMap.get(originStopId);
  const destStop = stopsMap.get(destStopId);
  if (!originStop || !destStop) return [];

  const activeServices = getActiveServiceIds(dataset, travelDate);
  if (activeServices.size === 0) return [];

  const activeTrips = dataset.trips.filter((t) => activeServices.has(t.service_id));
  const tripMap = new Map(activeTrips.map((t) => [t.trip_id, t]));

  const tripStopTimes = new Map<string, GtfsStopTime[]>();
  for (const st of dataset.stopTimes) {
    if (!tripMap.has(st.trip_id)) continue;
    const arr = tripStopTimes.get(st.trip_id) || [];
    arr.push(st);
    tripStopTimes.set(st.trip_id, arr);
  }
  tripStopTimes.forEach((arr) => arr.sort((a, b) => a.stop_sequence - b.stop_sequence));

  for (const tripId of new Set(dataset.frequencies.map((f) => f.trip_id))) {
    const base = tripStopTimes.get(tripId);
    const trip = tripMap.get(tripId);
    if (!base?.length || !trip) continue;
    tripStopTimes.delete(tripId);
    for (const f of dataset.frequencies.filter((x) => x.trip_id === tripId)) {
      for (let t = f.start_sec; t < f.end_sec; t += f.headway_secs) {
        const key = `${tripId}@${t}`;
        const shift = t - base[0].departure_sec;
        tripMap.set(key, trip);
        tripStopTimes.set(
          key,
          base.map((st) => ({
            ...st,
            trip_id: key,
            arrival_sec: st.arrival_sec + shift,
            departure_sec: st.departure_sec + shift,
          }))
        );
      }
    }
  }

  const footpaths = new Map<string, { toStopId: string; walkSec: number; distM: number }[]>();
  const addFootpath = (from: string, to: string, distM: number, walkSec: number) => {
    const list = footpaths.get(from) || [];
    if (!list.some((f) => f.toStopId === to)) {
      list.push({ toStopId: to, walkSec, distM });
      footpaths.set(from, list);
    }
  };

  for (const tr of dataset.transfers) {
    if (tr.transfer_type === 3) continue;
    const s1 = stopsMap.get(tr.from_stop_id);
    const s2 = stopsMap.get(tr.to_stop_id);
    if (!s1 || !s2) continue;
    const distM = Math.round(haversineMeters(s1.stop_lat, s1.stop_lon, s2.stop_lat, s2.stop_lon));
    addFootpath(
      tr.from_stop_id,
      tr.to_stop_id,
      distM,
      Math.max(tr.min_transfer_time ?? minTransferSec, Math.ceil(distM / 1.25))
    );
  }

  const byLat = [...dataset.stops].sort((a, b) => a.stop_lat - b.stop_lat);
  for (let i = 0; i < byLat.length; i++) {
    const s1 = byLat[i];
    for (let j = i + 1; j < byLat.length; j++) {
      const s2 = byLat[j];
      if ((s2.stop_lat - s1.stop_lat) * 111000 > maxWalkMeters) break;
      const distM = Math.round(haversineMeters(s1.stop_lat, s1.stop_lon, s2.stop_lat, s2.stop_lon));
      if (distM <= maxWalkMeters) {
        const walk = Math.max(minTransferSec, Math.ceil(distM / 1.25));
        addFootpath(s1.stop_id, s2.stop_id, distM, walk);
        addFootpath(s2.stop_id, s1.stop_id, distM, walk);
      }
    }
  }

  interface Label {
    arrivalSec: number;
    leg: RaptorLeg;
    prevStopId: string | null;
    prevRound: number;
  }

  const maxRounds = maxTransfers + 1;
  const tau: Map<string, number>[] = Array.from({ length: maxRounds + 1 }, () => new Map());
  const labels: Map<string, Label>[] = Array.from({ length: maxRounds + 1 }, () => new Map());

  tau[0].set(originStopId, departSec);
  let markedStops = new Set<string>([originStopId]);

  for (const fp of footpaths.get(originStopId) || []) {
    const arr = departSec + fp.walkSec;
    tau[0].set(fp.toStopId, arr);
    labels[0].set(fp.toStopId, {
      arrivalSec: arr,
      prevStopId: originStopId,
      prevRound: 0,
      leg: {
        type: 'WALK',
        fromStop: originStop,
        toStop: stopsMap.get(fp.toStopId)!,
        distanceMeters: fp.distM,
        durationSec: fp.walkSec,
        durationMin: Math.ceil(fp.walkSec / 60),
      },
    });
    markedStops.add(fp.toStopId);
  }

  for (let k = 1; k <= maxRounds; k++) {
    tau[k - 1].forEach((t, sid) => tau[k].set(sid, t));
    labels[k - 1].forEach((l, sid) => labels[k].set(sid, l));
    const nextMarked = new Set<string>();

    tripStopTimes.forEach((stList, tripId) => {
      const trip = tripMap.get(tripId);
      const route = trip ? routesMap.get(trip.route_id) : undefined;
      if (!trip || !route || stList.length < 2) return;

      let boardIdx = -1;
      for (let i = 0; i < stList.length; i++) {
        const st = stList[i];
        const prevArr = tau[k - 1].get(st.stop_id);

        if (boardIdx === -1) {
          const requiredReady = prevArr !== undefined ? prevArr + (k > 1 ? minTransferSec : 0) : Infinity;
          if (markedStops.has(st.stop_id) && st.departure_sec >= requiredReady) {
            boardIdx = i;
          }
          continue;
        }

        const bestAtStop = tau[k].get(st.stop_id) ?? Infinity;
        if (st.arrival_sec < bestAtStop) {
          const boardSt = stList[boardIdx];
          const fromStop = stopsMap.get(boardSt.stop_id)!;
          const toStop = stopsMap.get(st.stop_id)!;
          const legStopIds = stList.slice(boardIdx, i + 1).map((x) => x.stop_id);
          const durSec = st.arrival_sec - boardSt.departure_sec;

          tau[k].set(st.stop_id, st.arrival_sec);
          labels[k].set(st.stop_id, {
            arrivalSec: st.arrival_sec,
            prevStopId: boardSt.stop_id,
            prevRound: k - 1,
            leg: {
              type: 'BUS',
              route,
              trip,
              fromStop,
              toStop,
              stopIds: legStopIds,
              departureSec: boardSt.departure_sec,
              arrivalSec: st.arrival_sec,
              departureTime: formatSecToHhMm(boardSt.departure_sec),
              arrivalTime: formatSecToHhMm(st.arrival_sec),
              durationMin: Math.max(1, Math.round(durSec / 60)),
            },
          });
          nextMarked.add(st.stop_id);
        }
      }
    });

    for (const sid of Array.from(nextMarked)) {
      const arrAtSid = tau[k].get(sid);
      if (arrAtSid === undefined) continue;
      for (const fp of footpaths.get(sid) || []) {
        const walkArr = arrAtSid + fp.walkSec;
        if (walkArr < (tau[k].get(fp.toStopId) ?? Infinity)) {
          tau[k].set(fp.toStopId, walkArr);
          labels[k].set(fp.toStopId, {
            arrivalSec: walkArr,
            prevStopId: sid,
            prevRound: k,
            leg: {
              type: 'WALK',
              fromStop: stopsMap.get(sid)!,
              toStop: stopsMap.get(fp.toStopId)!,
              distanceMeters: fp.distM,
              durationSec: fp.walkSec,
              durationMin: Math.ceil(fp.walkSec / 60),
            },
          });
          nextMarked.add(fp.toStopId);
        }
      }
    }

    markedStops = nextMarked;
    if (markedStops.size === 0) break;
  }

  const journeys: RaptorJourney[] = [];
  const seenSignatures = new Set<string>();

  for (let k = 1; k <= maxRounds; k++) {
    if (!labels[k].has(destStopId)) continue;
    const legs: RaptorLeg[] = [];
    let currStop: string | null = destStopId;
    let currRound = k;
    let guard = 0;

    while (currStop && currStop !== originStopId && guard < 20) {
      guard++;
      const lbl = labels[currRound].get(currStop);
      if (!lbl) break;
      legs.unshift(lbl.leg);
      currStop = lbl.prevStopId;
      currRound = lbl.prevRound;
    }

    const busLegs = legs.filter((l): l is RaptorBusLeg => l.type === 'BUS');
    if (busLegs.length === 0) continue;

    const sig = busLegs
      .map((b) => `${b.trip.trip_id}@${b.departureSec}:${b.fromStop.stop_id}->${b.toStop.stop_id}`)
      .join('|');
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);

    const firstDepSec = busLegs[0].departureSec;
    const finalArrSec = tau[k].get(destStopId)!;
    const walkMeters = legs
      .filter((l): l is RaptorWalkLeg => l.type === 'WALK')
      .reduce((acc, w) => acc + w.distanceMeters, 0);

    journeys.push({
      id: `raptor-${k}-${sig}`,
      transfers: Math.max(0, busLegs.length - 1),
      departureSec: firstDepSec,
      arrivalSec: finalArrSec,
      departureTime: formatSecToHhMm(firstDepSec),
      arrivalTime: formatSecToHhMm(finalArrSec),
      totalDurationMin: Math.max(1, Math.round((finalArrSec - firstDepSec) / 60)),
      waitMin: Math.max(0, Math.round((firstDepSec - departSec) / 60)),
      walkMeters,
      crossesMidnight: finalArrSec >= 86400,
      legs,
    });
  }

  return journeys.sort(
    (a, b) => a.arrivalSec - b.arrivalSec || a.totalDurationMin - b.totalDurationMin || a.transfers - b.transfers
  );
}

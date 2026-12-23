import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

export const USER_AGENT = 'IndiaBus/1.0 (https://github.com/ap8400319189-gif/India_Bus)';

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function getPort(): number {
  const port = Number(process.env.PORT || 4000);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 4000;
}

export function getCorsOrigins(): string[] {
  const raw =
    process.env.CORS_ORIGIN ||
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getCacheDir(): string {
  return path.resolve(process.env.DATA_CACHE_DIR || './.cache/gtfs');
}

export function getRtCacheTtlMs(): number {
  const val = Number(process.env.RT_CACHE_TTL_MS || 15000);
  // Respect upstream polling guidance (at least 10s cache)
  return Number.isFinite(val) && val >= 10000 ? Math.min(val, 300000) : 15000;
}

export function getRtStaleRetainMs(): number {
  const val = Number(process.env.RT_STALE_RETAIN_MS || 600000);
  return Number.isFinite(val) && val >= 30000 ? Math.min(val, 3600000) : 600000;
}

export function getStaleThresholdSec(): number {
  const val = Number(process.env.STALE_THRESHOLD_SEC || 180);
  return Number.isFinite(val) && val >= 30 ? Math.min(val, 3600) : 180;
}

export function getFetchTimeoutMs(): number {
  const val = Number(process.env.FETCH_TIMEOUT_MS || 20000);
  return Number.isFinite(val) && val >= 2000 ? Math.min(val, 120000) : 20000;
}

export function getMaxZipBytes(): number {
  const val = Number(process.env.MAX_GTFS_ZIP_BYTES || 104857600);
  return Number.isFinite(val) && val > 0 ? val : 104857600;
}

export function getMaxRtBytes(): number {
  const val = Number(process.env.MAX_RT_BYTES || 26214400);
  return Number.isFinite(val) && val > 0 ? val : 26214400;
}

export function isValidFeedId(feedId: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(feedId);
}

export function isValidCoord(lat: unknown, lng: unknown): lat is number {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  // Reject "Null Island" (0, 0) placeholders from broken GPS trackers
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

export function isValidBbox(minLat: number, minLng: number, maxLat: number, maxLng: number): boolean {
  return (
    [minLat, minLng, maxLat, maxLng].every(Number.isFinite) &&
    minLat >= -90 &&
    maxLat <= 90 &&
    minLng >= -180 &&
    maxLng <= 180 &&
    minLat <= maxLat &&
    minLng <= maxLng
  );
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^\[?::\]?$/,
  /^\[?::1\]?$/,
  /^\[?::ffff:/i,
  /^\[?fc/i,
  /^\[?fd/i,
  /^\[?fe80/i,
  /\.local$/i,
  /\.internal$/i,
];

function isBlockedIpv4HexOrDotted(host: string): boolean {
  // Node's URL parser normalizes IPv4-mapped IPv6 like [::ffff:127.0.0.1] to [::ffff:7f00:1]
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean.startsWith('::ffff:')) return false;
  const rest = clean.slice('::ffff:'.length);
  const dotted = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(rest);
  if (dotted) {
    return PRIVATE_HOST_PATTERNS.some((re) => re.test(rest));
  }
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    const ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return PRIVATE_HOST_PATTERNS.some((re) => re.test(ip));
  }
  return true;
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (isBlockedIpv4HexOrDotted(host)) return false;
    if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) return false;
    return true;
  } catch {
    return false;
  }
}

export async function safeFetch(
  url: string,
  init: RequestInit = {},
  maxRedirects = 3
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafePublicHttpUrl(current)) {
      throw new Error('Blocked unsafe upstream URL');
    }
    const res = await fetch(current, {
      ...init,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop === maxRedirects) {
        throw new Error(`Upstream redirect rejected (HTTP ${res.status})`);
      }
      await res.body?.cancel().catch(() => undefined);
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

export function redactSecrets(input: string, secrets: (string | undefined)[]): string {
  let out = input;
  for (const s of secrets) {
    if (s && s.trim().length >= 4) {
      out = out.split(s.trim()).join('[REDACTED]');
    }
  }
  // Redact obvious query parameter secrets
  out = out.replace(/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s]+/gi, '$1[REDACTED]');
  return out;
}

export async function readResponseBytesWithLimit(res: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Upstream payload (${declared} bytes) exceeds configured limit (${maxBytes} bytes)`);
    }
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`Upstream payload exceeds configured limit (${maxBytes} bytes)`);
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`Upstream payload exceeds configured limit (${maxBytes} bytes)`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

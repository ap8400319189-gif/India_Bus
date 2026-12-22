export interface BusFeedCatalogEntry {
  id: string;
  state: string;
  name: string;
  modes: string[];
  zipUrl: string;
  source: string;
  license: string;
  hasLiveFeed: boolean;
  liveFeedUrl?: string;
}

export interface CatalogResponse {
  fetchedAt: string;
  sourceUrl: string;
  coveredBusFeeds: BusFeedCatalogEntry[];
  uncoveredReferenceCities: { name: string; state: string; reason: string }[];
}

let cachedCatalog: { data: CatalogResponse; expiresAt: number } | null = null;

function normalizeFeedList(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.feeds)) return obj.feeds as Record<string, unknown>[];
    return Object.entries(obj).map(([k, v]) =>
      v && typeof v === 'object' ? { id: k, ...(v as Record<string, unknown>) } : { id: k }
    );
  }
  return [];
}

export async function getBusFeedCatalog(forceRefresh = false): Promise<CatalogResponse> {
  if (!forceRefresh && cachedCatalog && Date.now() < cachedCatalog.expiresAt) {
    return cachedCatalog.data;
  }

  const catalogUrl =
    process.env.INDIA_GTFS_CATALOG_URL ||
    'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/feeds.json';
  const rawBase =
    process.env.INDIA_GTFS_RAW_BASE ||
    'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/';

  const res = await fetch(catalogUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch India_GTFS catalog (${res.status} ${res.statusText})`);
  }

  const json = await res.json();
  const entries = normalizeFeedList(json);

  const coveredBusFeeds: BusFeedCatalogEntry[] = [];

  for (const item of entries) {
    const rawModes = Array.isArray(item.modes)
      ? item.modes.map(String)
      : typeof item.mode === 'string'
      ? [item.mode]
      : [];

    // Import BUS feeds only (strictly exclude metro-only, rail-only, ferry-only)
    const isBus = rawModes.some((m) => m.toLowerCase().includes('bus'));
    if (!isBus) continue;

    const pathStr = String(item.path || item.file || item.zip || '').replace(/^\/+/, '');
    if (!pathStr) continue;

    const id = String(item.id || pathStr.replace(/\.zip$/i, '').replace(/\//g, '-'));
    const zipUrl = pathStr.startsWith('http') ? pathStr : `${rawBase}${pathStr}`;

    const src = (item.source ?? {}) as { name?: string; licence?: string };
    const rt = item.realtime as { vehicle_positions?: string } | null | undefined;

    coveredBusFeeds.push({
      id,
      state: String(item.state || pathStr.split('/')[0] || 'India'),
      name: String(item.name || item.city || id),
      modes: rawModes,
      zipUrl,
      source: src.name || 'reclaimchennai/India_GTFS',
      license: String(item.license || src.licence || 'Not stated; check before reuse. See state README in India_GTFS'),
      hasLiveFeed: Boolean(rt?.vehicle_positions),
      liveFeedUrl: rt?.vehicle_positions,
    });
  }

  const data: CatalogResponse = {
    fetchedAt: new Date().toISOString(),
    sourceUrl: catalogUrl,
    coveredBusFeeds,
    uncoveredReferenceCities: [],
  };

  cachedCatalog = { data, expiresAt: Date.now() + 10 * 60 * 1000 };
  return data;
}

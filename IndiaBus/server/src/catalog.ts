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

const UNCOVERED_REFERENCE = [
  { name: 'Kanpur', state: 'Uttar Pradesh', reason: 'No public GTFS bus feed in verified catalog' },
  { name: 'Lucknow', state: 'Uttar Pradesh', reason: 'No public GTFS bus feed in verified catalog' },
  { name: 'Jaipur', state: 'Rajasthan', reason: 'No public GTFS bus feed in verified catalog' },
];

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

    coveredBusFeeds.push({
      id,
      state: String(item.state || pathStr.split('/')[0] || 'India'),
      name: String(item.name || item.city || id),
      modes: rawModes,
      zipUrl,
      source: String(item.source || 'reclaimchennai/India_GTFS'),
      license: String(item.license || item.licence || 'See state README in India_GTFS'),
      hasLiveFeed: Boolean(item.realtime || item.gtfs_rt || item.live),
      liveFeedUrl: typeof item.gtfs_rt === 'string' ? item.gtfs_rt : undefined,
    });
  }

  const data: CatalogResponse = {
    fetchedAt: new Date().toISOString(),
    sourceUrl: catalogUrl,
    coveredBusFeeds,
    uncoveredReferenceCities: UNCOVERED_REFERENCE,
  };

  cachedCatalog = { data, expiresAt: Date.now() + 10 * 60 * 1000 };
  return data;
}

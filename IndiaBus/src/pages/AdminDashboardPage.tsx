import React, { useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Lock,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { TrackingStatusPill, formatFreshness } from '../components/StatusBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  API_BASE,
  syncCityBusFeed,
  type BackendHealth,
  type CatalogResponse,
  type LiveFeedHealthSummary,
} from '../services/transitApi';
import {
  extractGtfsZip,
  mergeCityDataset,
  parseAndValidateGtfs,
  sanitizeHttpUrl,
} from '../utils/gtfs';
import {
  DATA_STATUS,
  type CityRecord,
  type GtfsDataset,
  type GtfsImportPreview,
  type ImportLogEntry,
} from '../types';

let logSeq = 1;
function makeLogId(): string {
  logSeq += 1;
  return `admin-log-${Date.now()}-${logSeq}`;
}

export function AdminDashboardPage({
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
  useDocumentTitle('Admin');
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

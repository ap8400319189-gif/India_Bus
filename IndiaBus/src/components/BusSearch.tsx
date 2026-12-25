import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Bus,
  Calendar,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  Star,
} from 'lucide-react';
import { API_BASE } from '../services/transitApi';

export interface BusSearchPreset {
  from: string;
  to: string;
  date: string;
  seq: number;
}

interface AbhiBusService {
  optionNumber: number;
  operator: string;
  busType: string;
  departure: string;
  arrival: string;
  duration: string | null;
  fare: number | null;
  currency: string;
  rating: string | null;
  bookingUrl: string;
  busRef?: string | null;
}

interface AbhiBusSearchResponse {
  source: string;
  destination: string;
  date: string;
  page: number;
  totalAvailable: number | null;
  minFare: number | null;
  searchUrl: string;
  buses: AbhiBusService[];
  attribution: string;
  sourceUrl: string;
  cached: boolean;
  fetchedAt: string;
}

const ABHIBUS_HOME = 'https://www.abhibus.com';

export function todayInIst(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function BusSearch({
  preset,
  onSearchSubmit,
}: {
  preset?: BusSearchPreset | null;
  onSearchSubmit?: (params: { from: string; to: string; date: string }) => void;
}) {
  const minDate = todayInIst();
  const [from, setFrom] = useState<string>(preset?.from || '');
  const [to, setTo] = useState<string>(preset?.to || '');
  const [date, setDate] = useState<string>(preset?.date || minDate);

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AbhiBusSearchResponse | null>(null);

  const runSearch = useCallback(
    async (page = 1, override?: { from: string; to: string; date: string }) => {
      const src = (override?.from ?? from).trim();
      const dst = (override?.to ?? to).trim();
      const jdate = override?.date ?? date;
      if (src.length < 2 || dst.length < 2) {
        setError('Enter both departure and destination cities (at least 2 characters each).');
        return;
      }
      if (src.toLowerCase() === dst.toLowerCase()) {
        setError('Departure and destination cities must be different.');
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ from: src, to: dst, date: jdate, page: String(page) });
        const res = await fetch(`${API_BASE}/api/buses/search?${params.toString()}`, {
          headers: { Accept: 'application/json' },
        });
        const body = (await res.json().catch(() => null)) as
          | (AbhiBusSearchResponse & { error?: string })
          | null;
        if (!res.ok) {
          throw new Error(body?.error || `Bus search failed (HTTP ${res.status}).`);
        }
        if (!body || !Array.isArray(body.buses)) {
          throw new Error('Unexpected response format from bus search API.');
        }
        setResult(body);
      } catch (err) {
        if (page === 1) setResult(null);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to fetch buses right now. Please try abhibus.com.'
        );
      } finally {
        setLoading(false);
      }
    },
    [from, to, date]
  );

  useEffect(() => {
    if (!preset) return;
    setFrom(preset.from);
    setTo(preset.to);
    setDate(preset.date);
    void runSearch(1, { from: preset.from, to: preset.to, date: preset.date });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.seq]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const src = from.trim();
    const dst = to.trim();
    if (src.length >= 2 && dst.length >= 2 && src.toLowerCase() !== dst.toLowerCase()) {
      onSearchSubmit?.({ from: src, to: dst, date });
    }
    void runSearch(1);
  };

  const handleSwap = () => {
    setFrom(to);
    setTo(from);
  };

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            All India Bus Search
          </h1>
          <span
            className="text-[11px] font-bold px-2.5 py-0.5 rounded-full"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            Powered by AbhiBus
          </span>
        </div>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Search intercity private and state transport buses across India. Data sourced from{' '}
          <a
            href={ABHIBUS_HOME}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline"
            style={{ color: 'var(--accent)' }}
          >
            abhibus.com
          </a>
          . Seat selection and booking complete on AbhiBus.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="surface-card p-4 sm:p-5 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4">
            <label htmlFor="abhibus-from" className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1" style={{ color: 'var(--text-secondary)' }}>
              From
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--success)' }} />
              <input
                id="abhibus-from"
                type="text"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder="e.g. Kanpur"
                className="ui-input w-full pl-9 pr-3 py-2.5 text-sm font-medium"
                required
              />
            </div>
          </div>

          <div className="md:col-span-1 flex md:justify-center">
            <button
              type="button"
              onClick={handleSwap}
              aria-label="Swap From and To cities"
              className="ui-btn h-[42px] px-3 inline-flex items-center justify-center gap-1 text-xs font-semibold w-full md:w-auto"
            >
              <ArrowUpDown className="w-4 h-4" />
              <span className="md:hidden">Swap</span>
            </button>
          </div>

          <div className="md:col-span-4">
            <label htmlFor="abhibus-to" className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1" style={{ color: 'var(--text-secondary)' }}>
              To
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--accent)' }} />
              <input
                id="abhibus-to"
                type="text"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="e.g. Delhi"
                className="ui-input w-full pl-9 pr-3 py-2.5 text-sm font-medium"
                required
              />
            </div>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="abhibus-date" className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1" style={{ color: 'var(--text-secondary)' }}>
              Date
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-secondary)' }} />
              <input
                id="abhibus-date"
                type="date"
                value={date}
                min={minDate}
                onChange={(e) => setDate(e.target.value)}
                className="ui-input w-full pl-9 pr-3 py-2.5 text-sm font-medium"
                required
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="ui-btn-primary w-full sm:w-auto px-6 py-2.5 text-sm inline-flex items-center justify-center gap-2"
        >
          {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          <span>{loading ? 'Searching AbhiBus…' : 'Search Buses'}</span>
        </button>
      </form>

      {error && (
        <div className="surface-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
          <div className="flex items-start gap-2.5 text-sm">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
            <div>
              <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
                Search unavailable
              </div>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {error}
              </p>
            </div>
          </div>
          <a
            href={ABHIBUS_HOME}
            target="_blank"
            rel="noopener noreferrer"
            className="ui-btn px-3.5 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 no-underline"
            style={{ color: 'var(--accent)' }}
          >
            <span>Open abhibus.com</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {loading && !result && (
        <div className="surface-card p-10 text-center space-y-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          <RefreshCw className="w-6 h-6 mx-auto animate-spin" style={{ color: 'var(--accent)' }} />
          <div>Fetching bus options from AbhiBus…</div>
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-sm font-bold flex flex-wrap items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <span>{result.source}</span>
              <ArrowRight className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
              <span>{result.destination}</span>
              <span className="text-xs font-mono-num font-normal" style={{ color: 'var(--text-secondary)' }}>
                • {result.date}
                {result.totalAvailable !== null ? ` • ${result.totalAvailable} buses total` : ''}
                {result.minFare !== null ? ` • from ₹${result.minFare}` : ''}
                {result.cached ? ' • cached' : ''}
              </span>
            </div>
            <a
              href={result.searchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-bold inline-flex items-center gap-1"
              style={{ color: 'var(--accent)' }}
            >
              <span>View all on AbhiBus</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {result.buses.length === 0 ? (
            <div className="surface-card p-8 text-center space-y-2">
              <Bus className="w-7 h-7 mx-auto" style={{ color: 'var(--text-secondary)' }} />
              <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                No buses found for this route and date
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Check spelling, try another date, or verify directly on{' '}
                <a href={result.searchUrl || ABHIBUS_HOME} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: 'var(--accent)' }}>
                  abhibus.com
                </a>
                .
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {result.buses.map((bus) => (
                <article
                  key={`${result.page}-${bus.optionNumber}-${bus.busRef || bus.operator}`}
                  className="surface-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-extrabold truncate" style={{ color: 'var(--text-primary)' }}>
                        {bus.operator}
                      </h2>
                      {bus.rating && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full font-mono-num"
                          style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                        >
                          <Star className="w-3 h-3" />
                          {bus.rating}
                        </span>
                      )}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {bus.busType}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-mono-num pt-0.5">
                      <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                        {bus.departure}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                      <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                        {bus.arrival}
                      </span>
                      {bus.duration && (
                        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                          ({bus.duration})
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    {bus.fare !== null ? (
                      <div className="text-lg font-extrabold font-mono-num" style={{ color: 'var(--text-primary)' }}>
                        ₹{bus.fare}
                      </div>
                    ) : (
                      <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        Fare on AbhiBus
                      </div>
                    )}
                    <a
                      href={bus.bookingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ui-btn-primary px-3.5 py-2 text-xs inline-flex items-center gap-1.5 no-underline"
                    >
                      <span>Book on AbhiBus</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </article>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Showing page {result.page} ({result.buses.length} bus{result.buses.length === 1 ? '' : 'es'}) •{' '}
                  {result.attribution}.
                </div>
                <div className="flex items-center gap-2">
                  {result.page > 1 && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void runSearch(result.page - 1)}
                      className="ui-btn px-3 py-1.5 text-xs font-bold"
                    >
                      Previous
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void runSearch(result.page + 1)}
                    className="ui-btn px-3 py-1.5 text-xs font-bold"
                  >
                    {loading ? 'Loading…' : 'Next page'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  Clock,
  Footprints,
} from 'lucide-react';
import { IndiaBusMap } from '../components/IndiaBusMap';
import { StopAutocomplete } from '../components/StopAutocomplete';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { planRaptorJourneys } from '../utils/gtfs';
import type { GtfsDataset, LatLngTuple } from '../types';

export function PlanJourneyPage({ dataset }: { dataset: GtfsDataset }) {
  useDocumentTitle('Plan Journey');
  const [searchParams, setSearchParams] = useSearchParams();

  const fromId = searchParams.get('from') ?? (dataset.stops[0]?.stop_id || '');
  const toId = searchParams.get('to') ?? (dataset.stops[3]?.stop_id || dataset.stops[1]?.stop_id || '');
  const travelDate = searchParams.get('date') || new Date().toLocaleDateString('en-CA');
  const departTime = searchParams.get('time') || '08:50';
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);

  const updateParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setSelectedJourneyId(null);
  };

  const departSec = useMemo(() => {
    const [h, m] = departTime.split(':').map(Number);
    return ((h || 0) * 60 + (m || 0)) * 60;
  }, [departTime]);

  const journeys = useMemo(
    () =>
      planRaptorJourneys({
        dataset,
        originStopId: fromId,
        destStopId: toId,
        travelDate,
        departSec,
      }),
    [dataset, fromId, toId, travelDate, departSec]
  );

  const activeJourney = useMemo(
    () => journeys.find((j) => j.id === selectedJourneyId) || journeys[0] || null,
    [journeys, selectedJourneyId]
  );

  const originStop = dataset.stops.find((s) => s.stop_id === fromId);
  const mapCenter: LatLngTuple = originStop ? [originStop.stop_lat, originStop.stop_lon] : [26.48, 80.3];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
          RAPTOR Journey Planner
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Calendar-aware, multi-transfer routing limited to loaded timetable data (local or imported GTFS only).
        </p>
      </div>

      <div className="surface-card p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          <StopAutocomplete
            id="plan-from"
            label="From (Origin Stop)"
            placeholder="Search origin stop…"
            stops={dataset.stops}
            selectedStopId={fromId}
            onSelectStop={(s) => updateParam('from', s?.stop_id || '')}
          />
          <div className="flex justify-center pb-0.5">
            <button
              type="button"
              aria-label="Swap origin and destination"
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                if (toId) next.set('from', toId);
                else next.delete('from');
                if (fromId) next.set('to', fromId);
                else next.delete('to');
                setSearchParams(next, { replace: true });
                setSelectedJourneyId(null);
              }}
              className="w-10 h-10 ui-btn-icon flex items-center justify-center"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </div>
          <StopAutocomplete
            id="plan-to"
            label="To (Destination Stop)"
            placeholder="Search destination stop…"
            stops={dataset.stops}
            selectedStopId={toId}
            onSelectStop={(s) => updateParam('to', s?.stop_id || '')}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 surface-muted px-3 py-2">
            <Calendar className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
            <input
              aria-label="Travel date"
              type="date"
              value={travelDate}
              onChange={(e) => updateParam('date', e.target.value)}
              className="bg-transparent border-none outline-none text-xs font-mono-num"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
          <div className="flex items-center gap-2 surface-muted px-3 py-2">
            <Clock className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
            <input
              aria-label="Departure time"
              type="time"
              value={departTime}
              onChange={(e) => updateParam('time', e.target.value)}
              className="bg-transparent border-none outline-none text-xs font-mono-num"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            {journeys.length} Valid Itinerary Option{journeys.length === 1 ? '' : 's'} on {travelDate}
          </div>

          {!fromId || !toId ? (
            <div className="surface-card p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              Select both an origin and destination stop from the suggestions.
            </div>
          ) : journeys.length === 0 ? (
            <div className="surface-card p-6 text-center space-y-2">
              <AlertTriangle className="w-7 h-7 mx-auto" style={{ color: 'var(--warning)' }} />
              <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                No Scheduled Departure Found
              </div>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                No active GTFS trips connect these stops after {departTime} on {travelDate}.
              </p>
            </div>
          ) : (
            journeys.map((j) => {
              const isSelected = activeJourney?.id === j.id;
              return (
                <div
                  key={j.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedJourneyId(j.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedJourneyId(j.id);
                    }
                  }}
                  className="surface-card p-4 cursor-pointer transition-all"
                  style={isSelected ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px var(--accent-soft)' } : undefined}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-mono-num text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                      {j.departureTime} → {j.arrivalTime}
                    </div>
                    <span className="font-mono-num text-sm font-bold" style={{ color: 'var(--accent)' }}>
                      {j.totalDurationMin} min ride
                    </span>
                  </div>
                  {j.waitMin > 0 && (
                    <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      {j.waitMin} min wait after {departTime}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 mt-2.5">
                    {j.legs.map((leg, idx) =>
                      leg.type === 'BUS' ? (
                        <span
                          key={idx}
                          className="font-mono-num text-xs font-bold px-2.5 py-0.5 rounded-lg text-white"
                          style={{ backgroundColor: leg.route.route_color }}
                        >
                          {leg.route.route_short_name}
                        </span>
                      ) : (
                        <span
                          key={idx}
                          className="surface-muted px-2 py-0.5 text-[11px] font-semibold inline-flex items-center gap-1"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <Footprints className="w-3 h-3" /> {leg.distanceMeters}m
                        </span>
                      )
                    )}
                    <span className="text-xs ml-auto font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {j.transfers === 0 ? 'Direct' : `${j.transfers} Transfer${j.transfers > 1 ? 's' : ''}`}
                    </span>
                  </div>

                  <div className="mt-3 pt-3 border-t space-y-2 text-xs" style={{ borderColor: 'var(--border-color)' }}>
                    {j.legs.map((leg, idx) =>
                      leg.type === 'BUS' ? (
                        <div key={idx} className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                              Board {leg.route.route_short_name} at {leg.fromStop.stop_name} ({leg.departureTime})
                            </div>
                            <div style={{ color: 'var(--text-secondary)' }}>
                              Alight at {leg.toStop.stop_name} ({leg.arrivalTime} • {leg.durationMin} min)
                            </div>
                          </div>
                          <Link
                            to={`/routes/local/${encodeURIComponent(leg.route.route_id)}`}
                            onClick={(e) => e.stopPropagation()}
                            className="ui-btn px-2.5 py-1 text-[11px] font-bold shrink-0 no-underline"
                            style={{ color: 'var(--accent)' }}
                          >
                            Timetable
                          </Link>
                        </div>
                      ) : (
                        <div key={idx} style={{ color: 'var(--text-secondary)' }}>
                          Walk {leg.distanceMeters}m ({leg.durationMin} min) to {leg.toStop.stop_name}
                        </div>
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={mapCenter}
            zoom={12}
            heightClass="h-[520px]"
            dataset={dataset}
            highlightedJourney={activeJourney}
            showRoutes={false}
            showStops={false}
            showLiveVehicles={false}
          />
        </div>
      </div>
    </div>
  );
}

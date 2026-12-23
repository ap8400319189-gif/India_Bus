import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Clock,
  Info,
  LocateFixed,
  MapPin,
  RefreshCw,
  Route,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { StopAutocomplete } from './StopAutocomplete';
import { TrackingStatusPill } from './StatusBadge';
import { SimBusIcon } from './SimBusIcon';
import {
  SIM_DISCLAIMER,
  SIM_TYPE_META,
  type SimBusDetail,
  type SimBusType,
  type SimKnownStop,
  type SimSearchPayload,
  type SimVehiclePosition,
} from '../services/kanpurSimApi';
import type { GtfsStop } from '../types';

export interface KanpurSimPanelProps {
  knownStops: SimKnownStop[];
  vehicles: SimVehiclePosition[];
  totalRunning: number;
  typeCounts: Record<SimBusType, number>;
  serverTimeIst: string | null;
  loading: boolean;
  error: string | null;
  typeFilter: 'ALL' | SimBusType;
  quickReachingKanpur: boolean;
  searchQuery: string;
  onChangeTypeFilter: (next: 'ALL' | SimBusType) => void;
  onToggleReachingKanpur: () => void;
  onApplyJanrathNow: () => void;
  onClearFilters: () => void;
  onChangeSearchQuery: (q: string) => void;
  selectedBusDetail: SimBusDetail | null;
  selectedBusNo: string | null;
  detailLoading: boolean;
  detailError: string | null;
  onSelectBus: (busNo: string) => void;
  onCloseDetail: () => void;
  // From/To corridor search
  fromQuery: string;
  toQuery: string;
  fromCoords: { lat: number; lng: number } | null;
  onChangeFromQuery: (val: string) => void;
  onChangeToQuery: (val: string) => void;
  onClearFromCoords: () => void;
  onUseMyLocation: () => void;
  geoBusy: boolean;
  geoMessage: string | null;
  onSwapPlaces: () => void;
  onSubmitSearch: () => void;
  onClearSearch: () => void;
  searchLoading: boolean;
  searchError: string | null;
  searchResult: SimSearchPayload | null;
}

export function KanpurSimPanel({
  knownStops,
  vehicles,
  totalRunning,
  typeCounts,
  serverTimeIst,
  loading,
  error,
  typeFilter,
  quickReachingKanpur,
  searchQuery,
  onChangeTypeFilter,
  onToggleReachingKanpur,
  onApplyJanrathNow,
  onClearFilters,
  onChangeSearchQuery,
  selectedBusDetail,
  selectedBusNo,
  detailLoading,
  detailError,
  onSelectBus,
  onCloseDetail,
  fromQuery,
  toQuery,
  fromCoords,
  onChangeFromQuery,
  onChangeToQuery,
  onClearFromCoords,
  onUseMyLocation,
  geoBusy,
  geoMessage,
  onSwapPlaces,
  onSubmitSearch,
  onClearSearch,
  searchLoading,
  searchError,
  searchResult,
}: KanpurSimPanelProps) {
  const [showAllStops, setShowAllStops] = useState(false);

  const autocompleteStops: GtfsStop[] = useMemo(
    () =>
      knownStops.map((s) => ({
        stop_id: s.name.toLowerCase(),
        stop_name: s.name,
        stop_lat: s.lat,
        stop_lon: s.lon,
        cityId: s.isMajorCity ? 'major' : 'stop',
      })),
    [knownStops]
  );

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmitSearch();
  };

  const visibleList = vehicles.slice(0, 60);

  return (
    <div className="space-y-3 min-w-0">
      {/* Selected Bus Detail Panel */}
      {(selectedBusNo || detailLoading || detailError) && (
        <div className="surface-card p-3.5 space-y-3 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <TrackingStatusPill status="SIMULATED" />
                {selectedBusDetail && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold"
                    style={{
                      backgroundColor: SIM_TYPE_META[selectedBusDetail.type].bgSoft,
                      color: SIM_TYPE_META[selectedBusDetail.type].color,
                    }}
                  >
                    <SimBusIcon type={selectedBusDetail.type} size={14} />
                    <span>{SIM_TYPE_META[selectedBusDetail.type].short}</span>
                  </span>
                )}
              </div>
              <h3 className="text-sm font-extrabold font-mono-num" style={{ color: 'var(--text-primary)' }}>
                Service no. {selectedBusDetail?.serviceNo || selectedBusNo}
              </h3>
            </div>
            <button
              type="button"
              onClick={onCloseDetail}
              aria-label="Close service details"
              className="ui-btn-icon w-7 h-7 flex items-center justify-center shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            className="rounded-lg px-2.5 py-2 text-[11px] font-semibold flex items-start gap-1.5"
            style={{ backgroundColor: 'var(--sim-soft)', color: 'var(--sim)' }}
          >
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{SIM_DISCLAIMER}</span>
          </div>

          {detailLoading && !selectedBusDetail ? (
            <div className="py-4 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              Loading timetable details…
            </div>
          ) : detailError ? (
            <div className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
              {detailError}
            </div>
          ) : selectedBusDetail ? (
            <div className="space-y-3 text-xs">
              <div className="surface-muted p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {selectedBusDetail.from} → {selectedBusDetail.to}
                  </span>
                  <span className="font-mono-num text-[10px] font-bold shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    Route {selectedBusDetail.route_no}
                  </span>
                </div>
                {selectedBusDetail.viaStops.length > 0 && (
                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    Via: {selectedBusDetail.viaStops.join(', ')}
                  </div>
                )}
                {selectedBusDetail.isThroughHub && (
                  <div className="text-[10px] font-bold uppercase" style={{ color: 'var(--sim)' }}>
                    Passes through Kanpur (not origin/destination)
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 pt-1 font-mono-num">
                  <div>
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-secondary)' }}>
                      Departs
                    </div>
                    <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
                      {selectedBusDetail.depart} IST
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-secondary)' }}>
                      Arrives
                    </div>
                    <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
                      {selectedBusDetail.arrive} IST
                    </div>
                  </div>
                </div>
                {selectedBusDetail.crossesMidnight && (
                  <div className="text-[10px] font-semibold" style={{ color: 'var(--warning)' }}>
                    +1 indicates arrival after midnight (next day).
                  </div>
                )}
              </div>

              {selectedBusDetail.running && selectedBusDetail.position ? (
                <div className="grid grid-cols-2 gap-2">
                  <div className="surface-muted p-2">
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-secondary)' }}>
                      Next stop
                    </div>
                    <div className="font-bold truncate mt-0.5" style={{ color: 'var(--text-primary)' }}>
                      {selectedBusDetail.position.nextStop}
                    </div>
                  </div>
                  <div className="surface-muted p-2">
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-secondary)' }}>
                      Est. to next
                    </div>
                    <div className="font-bold font-mono-num mt-0.5" style={{ color: 'var(--text-primary)' }}>
                      ~{selectedBusDetail.position.minutesToNext} min (sched.)
                    </div>
                  </div>
                </div>
              ) : (
                <div className="surface-muted p-2.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  <strong style={{ color: 'var(--text-primary)' }}>Not yet running.</strong> Next scheduled departure:{' '}
                  {selectedBusDetail.nextDepartureLabel || `${selectedBusDetail.depart} IST`}.
                </div>
              )}

              {/* Stop-wise timetable */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wide flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                    <Route className="w-3.5 h-3.5" />
                    Stop-wise sample timetable ({selectedBusDetail.stops.length})
                  </span>
                  {selectedBusDetail.stops.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setShowAllStops((v) => !v)}
                      className="text-[10px] font-bold bg-transparent border-none cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      {showAllStops ? 'Compact' : 'Show all'}
                    </button>
                  )}
                </div>
                <div className={`space-y-1 ${showAllStops ? 'max-h-60 overflow-y-auto pr-1' : ''}`}>
                  {(showAllStops || selectedBusDetail.stops.length <= 5
                    ? selectedBusDetail.stops
                    : selectedBusDetail.stops.filter(
                        (s, idx) =>
                          idx === 0 ||
                          idx === selectedBusDetail.stops.length - 1 ||
                          s.state === 'next' ||
                          s.state === 'current' ||
                          s.isMajorCity
                      )
                  ).map((st) => (
                    <div
                      key={`${st.name}-${st.offsetMin}`}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg"
                      style={{
                        backgroundColor:
                          st.state === 'next' ? 'var(--warning-soft)' : st.state === 'current' ? 'var(--sim-soft)' : 'transparent',
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              st.state === 'passed'
                                ? 'var(--border-strong)'
                                : st.state === 'next'
                                ? 'var(--warning)'
                                : st.state === 'current'
                                ? 'var(--sim)'
                                : 'var(--accent)',
                          }}
                        />
                        <span
                          className={`truncate ${st.isMajorCity ? 'font-extrabold' : 'font-medium'}`}
                          style={{
                            color: st.state === 'passed' ? 'var(--text-secondary)' : 'var(--text-primary)',
                          }}
                        >
                          {st.name}
                          {st.state === 'next' && <span className="ml-1 text-[10px] font-bold" style={{ color: 'var(--warning)' }}>(next)</span>}
                        </span>
                      </div>
                      <span className="font-mono-num text-[11px] shrink-0" style={{ color: 'var(--text-secondary)' }}>
                        {st.scheduledTime}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  Major cities in bold. Sample timings only — no fares, seat availability, delays, or speeds are provided.
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Nearest-Bus Corridor Search (From / To) */}
      <form onSubmit={handleFormSubmit} className="surface-card p-3.5 space-y-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
            <MapPin className="w-3.5 h-3.5" style={{ color: 'var(--sim)' }} />
            <span>Find nearest simulated bus</span>
          </h2>
          {searchResult && (
            <button
              type="button"
              onClick={onClearSearch}
              className="text-[11px] font-bold bg-transparent border-none cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              Clear
            </button>
          )}
        </div>

        <StopAutocomplete
          id="kanpur-sim-from"
          label="From"
          placeholder="City or place in India (e.g. Kanpur, Unnao)"
          stops={autocompleteStops}
          selectedStopId={autocompleteStops.find((s) => s.stop_name.toLowerCase() === fromQuery.trim().toLowerCase())?.stop_id || ''}
          onSelectStop={(st) => {
            if (st) {
              onChangeFromQuery(st.stop_name);
              onClearFromCoords();
            }
          }}
          allowFreeText
          externalQuery={fromQuery}
          onQueryChange={(val) => {
            onChangeFromQuery(val);
            onClearFromCoords();
          }}
          icon={<MapPin className="w-3.5 h-3.5" style={{ color: '#16A34A' }} />}
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onUseMyLocation}
            disabled={geoBusy}
            className="ui-btn px-2.5 py-1.5 text-[11px] font-semibold inline-flex items-center gap-1 flex-1 justify-center"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>{geoBusy ? 'Locating…' : fromCoords ? 'Location set' : 'Use my location'}</span>
          </button>
          <button
            type="button"
            onClick={onSwapPlaces}
            aria-label="Swap From and To places"
            className="ui-btn px-2.5 py-1.5 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>Swap</span>
          </button>
        </div>
        {geoMessage && (
          <div className="text-[11px]" style={{ color: 'var(--warning)' }}>
            {geoMessage}
          </div>
        )}

        <StopAutocomplete
          id="kanpur-sim-to"
          label="To (optional)"
          placeholder="Destination city or place"
          stops={autocompleteStops}
          selectedStopId={autocompleteStops.find((s) => s.stop_name.toLowerCase() === toQuery.trim().toLowerCase())?.stop_id || ''}
          onSelectStop={(st) => {
            if (st) onChangeToQuery(st.stop_name);
          }}
          allowFreeText
          externalQuery={toQuery}
          onQueryChange={onChangeToQuery}
          icon={<MapPin className="w-3.5 h-3.5" style={{ color: '#2563EB' }} />}
        />

        <button
          type="submit"
          disabled={searchLoading}
          className="ui-btn-primary w-full py-2 text-xs inline-flex items-center justify-center gap-1.5"
        >
          {searchLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          <span>{searchLoading ? 'Searching…' : 'Search simulated buses'}</span>
        </button>

        <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
          Location is optional and never stored. Unlisted places are geocoded in India only when you submit.
        </div>

        {searchError && (
          <div className="surface-muted p-2.5 text-xs font-medium" style={{ color: 'var(--danger)' }}>
            {searchError}
          </div>
        )}

        {searchResult && (
          <div className="space-y-2.5 pt-1">
            <div className="text-[10px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              {searchResult.fromPlace.label}
              {searchResult.toPlace ? ` → ${searchResult.toPlace.label}` : ''} •{' '}
              {searchResult.distanceNote}
            </div>

            {searchResult.matches.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                  Running now ({searchResult.matches.length})
                </div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                  {searchResult.matches.slice(0, 12).map((m) => (
                    <button
                      key={m.serviceNo}
                      type="button"
                      onClick={() => onSelectBus(m.serviceNo)}
                      className="w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors"
                      style={{
                        backgroundColor: selectedBusNo === m.serviceNo ? 'var(--sim-soft)' : 'var(--bg-muted)',
                        borderColor: selectedBusNo === m.serviceNo ? 'var(--sim)' : 'var(--border-color)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-bold min-w-0" style={{ color: 'var(--text-primary)' }}>
                          <SimBusIcon type={m.type} size={15} />
                          <span className="truncate">Service no. {m.serviceNo}</span>
                        </span>
                        <span className="font-mono-num text-[10px] font-bold shrink-0" style={{ color: 'var(--sim)' }}>
                          ~{m.etaToBoardingMin} min
                        </span>
                      </div>
                      <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        {m.from} → {m.to}
                        {m.viaStops.length > 0 && (
                          <span style={{ color: 'var(--text-secondary)' }}> • Route {m.route_no}</span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono-num mt-0.5 flex flex-wrap gap-x-2" style={{ color: 'var(--text-secondary)' }}>
                        <span>~{m.remainingKmApprox} km away</span>
                        <span>~{m.fromRoadKmApprox} km from road</span>
                        <span>Board {m.boardingTime}</span>
                        {m.destArrivalTime && <span>Dest {m.destArrivalTime}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="surface-muted p-2.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <div className="font-bold" style={{ color: 'var(--text-primary)' }}>
                  No running buses match right now.
                </div>
                {searchResult.upcoming.length === 0 && (
                  <div className="mt-1">
                    No routes pass within {searchResult.maxCorridorKm} km of these places.
                  </div>
                )}
              </div>
            )}

            {searchResult.upcoming.length > 0 && (
              <div className="surface-muted p-2.5 space-y-1.5" aria-label="Departing later">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-primary)' }}>
                    Departing later
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                    Ordered by boarding time
                  </div>
                </div>
                <div className="space-y-1.5">
                  {searchResult.upcoming.map((u) => (
                    <button
                      key={u.serviceNo}
                      type="button"
                      onClick={() => onSelectBus(u.serviceNo)}
                      className="w-full text-left p-2 rounded-lg border cursor-pointer transition-colors"
                      style={{
                        backgroundColor: selectedBusNo === u.serviceNo ? 'var(--sim-soft)' : 'var(--bg-card)',
                        borderColor: selectedBusNo === u.serviceNo ? 'var(--sim)' : 'var(--border-color)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-mono-num font-bold min-w-0" style={{ color: 'var(--text-primary)' }}>
                          <SimBusIcon type={u.type} size={14} />
                          <span className="truncate">Service no. {u.serviceNo}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase shrink-0" style={{ color: 'var(--sim)' }}>
                          <Clock className="w-3 h-3" />
                          not yet running
                        </span>
                      </div>
                      <div className="text-[10px] mt-0.5 font-mono-num flex flex-wrap gap-x-2" style={{ color: 'var(--text-secondary)' }}>
                        <span>{u.from} → {u.to}</span>
                        <span>Board {u.boardingTime}</span>
                        <span>Depart {u.depart}</span>
                        {u.destArrivalTime && <span>Dest {u.destArrivalTime}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </form>

      {/* Legend, Category Filters & Quick Filters */}
      <div className="surface-card p-3.5 space-y-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wide" style={{ color: 'var(--text-primary)' }}>
            Types &amp; quick filters
          </h2>
          {(typeFilter !== 'ALL' || quickReachingKanpur || searchQuery.trim()) && (
            <button
              type="button"
              onClick={onClearFilters}
              className="text-[10px] font-bold bg-transparent border-none cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              Reset
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Simulated bus type filters">
          {(['J', 'G', 'P'] as const).map((t) => {
            const active = typeFilter === t;
            return (
              <button
                key={t}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeTypeFilter(active ? 'ALL' : t)}
                className="px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 border cursor-pointer"
                style={{
                  backgroundColor: active ? SIM_TYPE_META[t].bgSoft : 'var(--bg-muted)',
                  borderColor: active ? SIM_TYPE_META[t].color : 'var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <SimBusIcon type={t} size={15} />
                <span>{SIM_TYPE_META[t].short}</span>
                <span className="font-mono-num opacity-75">({typeCounts[t]})</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={quickReachingKanpur}
            onClick={onToggleReachingKanpur}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer"
            style={{
              backgroundColor: quickReachingKanpur ? 'var(--sim-soft)' : 'var(--bg-card)',
              borderColor: quickReachingKanpur ? 'var(--sim)' : 'var(--border-color)',
              color: quickReachingKanpur ? 'var(--sim)' : 'var(--text-primary)',
            }}
          >
            Reaching Kanpur
          </button>
          <button
            type="button"
            onClick={onApplyJanrathNow}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer inline-flex items-center gap-1"
            style={{
              backgroundColor: typeFilter === 'J' ? SIM_TYPE_META.J.bgSoft : 'var(--bg-card)',
              borderColor: typeFilter === 'J' ? SIM_TYPE_META.J.color : 'var(--border-color)',
              color: typeFilter === 'J' ? SIM_TYPE_META.J.color : 'var(--text-primary)',
            }}
          >
            <Sparkles className="w-3 h-3" />
            <span>Janrath now</span>
          </button>
        </div>

        <div className="relative">
          <Search
            className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-secondary)' }}
          />
          <input
            type="text"
            aria-label="Filter simulated buses by service number, city, route, or type"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Service no., city, route no., or type…"
            className="ui-input w-full pl-8 pr-7 py-1.5 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => onChangeSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 bg-transparent border-none cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Running Simulated Services List */}
      <div className="surface-card p-3.5 space-y-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wide" style={{ color: 'var(--text-primary)' }}>
            Simulated ({vehicles.length} / {totalRunning})
          </h2>
          {serverTimeIst && (
            <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-secondary)' }}>
              {serverTimeIst.split(' ')[1]} IST
            </span>
          )}
        </div>
        <div className="text-[10px] font-medium" style={{ color: 'var(--sim)' }}>
          {SIM_DISCLAIMER}
        </div>

        {loading && vehicles.length === 0 ? (
          <div className="py-6 text-center text-xs space-y-1.5" style={{ color: 'var(--text-secondary)' }}>
            <RefreshCw className="w-4 h-4 mx-auto animate-spin" style={{ color: 'var(--sim)' }} />
            <div>Calculating timetable positions…</div>
          </div>
        ) : error ? (
          <div className="surface-muted p-3 text-xs" style={{ color: 'var(--danger)' }}>
            {error}
          </div>
        ) : visibleList.length === 0 ? (
          <div className="surface-muted p-3 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
            No simulated services match your current filters.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
            {visibleList.map((v) => {
              const isActive = selectedBusNo === v.serviceNo;
              return (
                <button
                  key={v.serviceNo}
                  type="button"
                  onClick={() => onSelectBus(v.serviceNo)}
                  className="w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: isActive ? 'var(--sim-soft)' : 'var(--bg-muted)',
                    borderColor: isActive ? 'var(--sim)' : 'var(--border-color)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-extrabold min-w-0" style={{ color: 'var(--text-primary)' }}>
                      <SimBusIcon type={v.type} size={15} />
                      <span className="truncate">Service no. {v.serviceNo}</span>
                    </span>
                    <span className="text-[10px] font-mono-num font-bold shrink-0" style={{ color: 'var(--sim)' }}>
                      R{v.route_no}
                    </span>
                  </div>
                  <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-primary)' }}>
                    {v.from} → {v.to}
                  </div>
                  <div className="text-[10px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Next: {v.nextStop} (~{v.minutesToNext} min sched.) • {v.depart}–{v.arrive}
                  </div>
                </button>
              );
            })}
            {vehicles.length > visibleList.length && (
              <div className="text-[10px] text-center pt-1" style={{ color: 'var(--text-secondary)' }}>
                Showing {visibleList.length} of {vehicles.length}. Use filters to narrow down.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

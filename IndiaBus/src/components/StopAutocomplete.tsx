import React, { useEffect, useMemo, useState } from 'react';
import type { GtfsStop } from '../types';

interface StopAutocompleteProps {
  id: string;
  label: string;
  placeholder: string;
  stops: GtfsStop[];
  selectedStopId: string;
  onSelectStop: (stop: GtfsStop | null) => void;
  icon?: React.ReactNode;
  allowFreeText?: boolean;
  externalQuery?: string;
  onQueryChange?: (value: string) => void;
}

export function StopAutocomplete({
  id,
  label,
  placeholder,
  stops,
  selectedStopId,
  onSelectStop,
  icon,
  allowFreeText = false,
  externalQuery,
  onQueryChange,
}: StopAutocompleteProps) {
  const selectedStop = useMemo(
    () => stops.find((s) => s.stop_id === selectedStopId) || null,
    [stops, selectedStopId]
  );
  const [internalQuery, setInternalQuery] = useState<string>(selectedStop?.stop_name || '');
  const [open, setOpen] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const isControlledQuery = externalQuery !== undefined;
  const query = isControlledQuery ? externalQuery : internalQuery;
  const updateQuery = (next: string) => {
    if (!isControlledQuery) setInternalQuery(next);
    onQueryChange?.(next);
  };

  useEffect(() => {
    if (!allowFreeText && !isControlledQuery) {
      setInternalQuery(selectedStop ? selectedStop.stop_name : '');
    } else if (selectedStop && !isControlledQuery) {
      setInternalQuery(selectedStop.stop_name);
    }
  }, [selectedStop, allowFreeText, isControlledQuery]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stops
      .filter(
        (s) =>
          !q ||
          s.stop_name.toLowerCase().includes(q) ||
          s.stop_id.toLowerCase().includes(q) ||
          s.cityId.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [query, stops]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      setActiveIndex(0);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, matches.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && open && activeIndex >= 0 && matches[activeIndex]) {
      e.preventDefault();
      onSelectStop(matches[activeIndex]);
      updateQuery(matches[activeIndex].stop_name);
      setOpen(false);
      setActiveIndex(-1);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const listboxId = `${id}-listbox`;

  return (
    <div className="relative">
      <label
        htmlFor={id}
        className="block text-[11px] font-bold uppercase tracking-wider mb-1.5 ml-1"
        style={{ color: 'var(--text-secondary)' }}
      >
        {label}
      </label>
      <div className="relative flex items-center">
        {icon && <span className="absolute left-3.5 pointer-events-none">{icon}</span>}
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
          onKeyDown={handleKeyDown}
          onChange={(e) => {
            const val = e.target.value;
            updateQuery(val);
            setOpen(true);
            setActiveIndex(0);
            const exact = stops.find((s) => s.stop_name.toLowerCase() === val.trim().toLowerCase());
            onSelectStop(exact || null);
          }}
          placeholder={placeholder}
          className={`ui-input w-full ${icon ? 'pl-10' : 'pl-4'} pr-4 py-2.5 text-sm font-medium`}
        />
      </div>

      {open && matches.length > 0 && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-40 left-0 right-0 mt-1.5 surface-card p-1.5 space-y-0.5 max-h-64 overflow-y-auto"
        >
          {matches.map((st, idx) => (
            <button
              type="button"
              key={st.stop_id}
              id={`${id}-opt-${idx}`}
              role="option"
              aria-selected={idx === activeIndex || st.stop_id === selectedStopId}
              onMouseDown={() => {
                onSelectStop(st);
                updateQuery(st.stop_name);
                setOpen(false);
                setActiveIndex(-1);
              }}
              className="w-full text-left px-3 py-2 rounded-lg text-sm flex items-center justify-between gap-2 border-none cursor-pointer transition-colors"
              style={{
                backgroundColor: idx === activeIndex ? 'var(--accent-soft)' : 'transparent',
                color: 'var(--text-primary)',
              }}
            >
              <span className="font-semibold truncate">{st.stop_name}</span>
              <span
                className="text-[10px] font-bold uppercase shrink-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                {st.cityId}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

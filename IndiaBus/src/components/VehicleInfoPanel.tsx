import { Bus, Clock, Compass, Gauge, MapPin, Navigation, Route as RouteIcon, X } from 'lucide-react';
import type { LiveVehicleObservation } from '../types';
import { TrackingStatusPill, formatFreshness } from './StatusBadge';

function formatEta(etaSec?: number): string | null {
  if (typeof etaSec !== 'number' || !Number.isFinite(etaSec)) return null;
  const dt = new Date(etaSec * 1000);
  return `${dt.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })} IST`;
}

function formatDelay(delaySec?: number): { label: string; color: string } | null {
  if (typeof delaySec !== 'number' || !Number.isFinite(delaySec)) return null;
  const min = Math.round(delaySec / 60);
  if (Math.abs(min) < 1) return { label: 'On time', color: 'var(--success)' };
  if (min > 0) return { label: `+${min} min late`, color: 'var(--warning)' };
  return { label: `${Math.abs(min)} min early`, color: 'var(--accent)' };
}

export function VehicleInfoPanel({
  vehicle,
  onClose,
  onInspectRoute,
}: {
  vehicle: LiveVehicleObservation;
  onClose: () => void;
  onInspectRoute?: (routeId: string) => void;
}) {
  const updatedTime = `${new Date(vehicle.sourceTimestamp * 1000).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Kolkata',
  })} IST`;
  const etaStr = formatEta(vehicle.etaSec);
  const delayInfo = formatDelay(vehicle.delaySec);
  const speedKmh =
    typeof vehicle.speedMps === 'number' && Number.isFinite(vehicle.speedMps)
      ? `${(vehicle.speedMps * 3.6).toFixed(1)} km/h`
      : 'Not reported';

  return (
    <aside
      aria-label="Selected bus details"
      className="surface-card p-4 space-y-3.5 text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className="min-w-[2.75rem] max-w-[125px] h-10 px-2.5 rounded-xl flex items-center justify-center text-white font-mono-num text-[11px] font-extrabold shrink-0 truncate"
            style={{ backgroundColor: vehicle.routeColor || 'var(--accent)' }}
            title={vehicle.routeShortName || vehicle.routeNumber || vehicle.vehicleId}
          >
            <span className="truncate">
              {vehicle.routeShortName || vehicle.routeNumber || <Bus className="w-5 h-5" />}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {vehicle.licensePlate || vehicle.label || vehicle.vehicleId}
            </div>
            <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
              {vehicle.routeLongName ||
                (vehicle.routeId ? `Route ${vehicle.routeShortName || vehicle.routeId}` : 'Unmatched route (GPS only)')}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close bus details"
          className="w-8 h-8 ui-btn-icon flex items-center justify-center shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <TrackingStatusPill status={vehicle.trackingStatus} freshnessSec={vehicle.freshnessSec} />
        {delayInfo && (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono-num"
            style={{ color: delayInfo.color, backgroundColor: 'var(--bg-muted)' }}
          >
            {delayInfo.label}
          </span>
        )}
        {vehicle.scheduleRelationship && vehicle.scheduleRelationship !== 'SCHEDULED' && (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase"
            style={{ color: 'var(--warning)', backgroundColor: 'var(--warning-soft)' }}
          >
            {vehicle.scheduleRelationship}
          </span>
        )}
        {vehicle.serviceClass && (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold"
            style={{ color: 'var(--accent)', backgroundColor: 'var(--accent-soft)' }}
          >
            {vehicle.serviceClass}
          </span>
        )}
        {vehicle.electric && (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold"
            style={{ color: 'var(--success)', backgroundColor: 'var(--success-soft)' }}
          >
            EV
          </span>
        )}
        {vehicle.ac && (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold"
            style={{ color: 'var(--text-primary)', backgroundColor: 'var(--bg-muted)' }}
          >
            AC
          </span>
        )}
        {vehicle.lowFloor && (
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold"
            style={{ color: 'var(--text-primary)', backgroundColor: 'var(--bg-muted)' }}
          >
            Low-Floor
          </span>
        )}
      </div>

      <div className="surface-muted p-3 space-y-2 text-xs">
        {(vehicle.origin || vehicle.destination) && (
          <div className="flex items-start gap-2">
            <RouteIcon className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
            <div style={{ color: 'var(--text-primary)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Corridor: </span>
              <strong>{vehicle.origin || '—'}</strong> → <strong>{vehicle.destination || '—'}</strong>
            </div>
          </div>
        )}

        <div className="flex items-start gap-2">
          <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: 'var(--success)' }} />
          <div>
            <span style={{ color: 'var(--text-secondary)' }}>Position: </span>
            <span className="font-mono-num font-semibold" style={{ color: 'var(--text-primary)' }}>
              {vehicle.lat.toFixed(5)}, {vehicle.lng.toFixed(5)}
            </span>
          </div>
        </div>

        <div className="flex items-start gap-2">
          <Navigation className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
          <div style={{ color: 'var(--text-primary)' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Next Stop: </span>
            <strong>{vehicle.nextStopName || vehicle.nextStopId || 'Not published in feed'}</strong>
            {etaStr && (
              <span className="ml-1.5 font-mono-num font-bold" style={{ color: 'var(--success)' }}>
                (ETA {etaStr})
              </span>
            )}
          </div>
        </div>

        {vehicle.currentStopName && (
          <div className="flex items-start gap-2">
            <Bus className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <div style={{ color: 'var(--text-primary)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Current Stop: </span>
              <span>{vehicle.currentStopName}</span>
              {vehicle.currentStatus && (
                <span className="ml-1 text-[10px] uppercase" style={{ color: 'var(--text-secondary)' }}>
                  ({vehicle.currentStatus.replace(/_/g, ' ')})
                </span>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1.5 border-t" style={{ borderColor: 'var(--border-color)' }}>
          <div className="flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
            <span className="font-mono-num">{speedKmh}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
            <span className="font-mono-num">
              {typeof vehicle.bearing === 'number' ? `${Math.round(vehicle.bearing)}°` : 'N/A'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 pt-1" style={{ color: 'var(--text-secondary)' }}>
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span className="font-mono-num">
            Last GPS fix: {updatedTime} ({formatFreshness(vehicle.freshnessSec)})
          </span>
        </div>
      </div>

      <div className="text-[11px] flex flex-wrap gap-x-3 gap-y-1" style={{ color: 'var(--text-secondary)' }}>
        <span>ID: <strong className="font-mono-num">{vehicle.vehicleId}</strong></span>
        {vehicle.tripId && <span>Trip: <strong className="font-mono-num">{vehicle.tripId}</strong></span>}
        {vehicle.operator && <span>Operator: <strong>{vehicle.operator}</strong></span>}
        {vehicle.depot && <span>Depot: <strong>{vehicle.depot}</strong></span>}
      </div>

      {vehicle.routeId && onInspectRoute && (
        <button
          type="button"
          onClick={() => onInspectRoute(vehicle.routeId!)}
          className="ui-btn-primary w-full py-2 text-xs flex items-center justify-center gap-1.5"
        >
          <RouteIcon className="w-3.5 h-3.5" />
          <span>View Route &amp; Timetable</span>
        </button>
      )}
    </aside>
  );
}

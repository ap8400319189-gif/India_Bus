import type { SimBusType } from '../services/kanpurSimApi';

/**
 * Distinct non-pulsing shapes + colors for the 3 Kanpur sample bus categories.
 * Shared between Leaflet divIcon markers and React legend/filter badges.
 */
export function getSimBusSvgMarkup(type: SimBusType, size = 22, isSelected = false): string {
  const stroke = isSelected ? '#1D4ED8' : '#FFFFFF';
  const sw = isSelected ? 2.1 : 1.4;

  if (type === 'J') {
    // Janrath (AC): sleek slanted express capsule with roof AC pod (pink)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 28 24" aria-hidden="true">
      <rect x="8" y="2.5" width="12" height="3.2" rx="1.4" fill="#9D174D" stroke="${stroke}" stroke-width="0.9"/>
      <path d="M5 6.5 H22 L25.5 13 L24 18 H3.5 L2.5 12 Z" fill="#DB2777" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
      <path d="M7.5 8.8 H20.5 L22.2 12.2 H6.5 Z" fill="#FCE7F3" opacity="0.95"/>
      <circle cx="8" cy="18.6" r="2.2" fill="#1F2937" stroke="#fff" stroke-width="0.9"/>
      <circle cx="19.5" cy="18.6" r="2.2" fill="#1F2937" stroke="#fff" stroke-width="0.9"/>
    </svg>`;
  }

  if (type === 'G') {
    // Government (UPSRTC): boxy upright bus body with "UP" badge (green)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 28 24" aria-hidden="true">
      <rect x="3" y="4" width="22" height="14" rx="2" fill="#15803D" stroke="${stroke}" stroke-width="${sw}"/>
      <rect x="5.5" y="6.2" width="17" height="4.2" rx="0.8" fill="#DCFCE7" opacity="0.95"/>
      <text x="14" y="15.8" text-anchor="middle" font-family="Arial,sans-serif" font-size="6.2" font-weight="800" fill="#FFFFFF">UP</text>
      <circle cx="8.2" cy="18.6" r="2.2" fill="#1F2937" stroke="#fff" stroke-width="0.9"/>
      <circle cx="19.8" cy="18.6" r="2.2" fill="#1F2937" stroke="#fff" stroke-width="0.9"/>
    </svg>`;
  }

  // Private: compact rounded-square minibus with bright yellow headlight (orange)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 28 24" aria-hidden="true">
    <rect x="4.5" y="4.5" width="19" height="13.5" rx="4.5" fill="#EA580C" stroke="${stroke}" stroke-width="${sw}"/>
    <rect x="7.5" y="7" width="13" height="4.8" rx="1.2" fill="#FFEDD5" opacity="0.95"/>
    <circle cx="9" cy="14.7" r="1.4" fill="#FDE047"/>
    <circle cx="19" cy="14.7" r="1.4" fill="#FDE047"/>
    <circle cx="9" cy="18.6" r="2.1" fill="#1F2937" stroke="#fff" stroke-width="0.9"/>
    <circle cx="19" cy="18.6" r="2.1" fill="#1F2937" stroke="#fff" stroke-width="0.9"/>
  </svg>`;
}

export function SimBusIcon({ type, size = 18 }: { type: SimBusType; size?: number }) {
  if (type === 'J') {
    return (
      <svg width={size} height={Math.round((size * 24) / 28)} viewBox="0 0 28 24" aria-hidden="true" className="shrink-0">
        <rect x="8" y="2.5" width="12" height="3.2" rx="1.4" fill="#9D174D" />
        <path d="M5 6.5 H22 L25.5 13 L24 18 H3.5 L2.5 12 Z" fill="#DB2777" stroke="#FFFFFF" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M7.5 8.8 H20.5 L22.2 12.2 H6.5 Z" fill="#FCE7F3" />
        <circle cx="8" cy="18.6" r="2.2" fill="#1F2937" />
        <circle cx="19.5" cy="18.6" r="2.2" fill="#1F2937" />
      </svg>
    );
  }
  if (type === 'G') {
    return (
      <svg width={size} height={Math.round((size * 24) / 28)} viewBox="0 0 28 24" aria-hidden="true" className="shrink-0">
        <rect x="3" y="4" width="22" height="14" rx="2" fill="#15803D" stroke="#FFFFFF" strokeWidth="1.2" />
        <rect x="5.5" y="6.2" width="17" height="4.2" rx="0.8" fill="#DCFCE7" />
        <text x="14" y="15.8" textAnchor="middle" fontFamily="Arial,sans-serif" fontSize="6.2" fontWeight="800" fill="#FFFFFF">UP</text>
        <circle cx="8.2" cy="18.6" r="2.2" fill="#1F2937" />
        <circle cx="19.8" cy="18.6" r="2.2" fill="#1F2937" />
      </svg>
    );
  }
  return (
    <svg width={size} height={Math.round((size * 24) / 28)} viewBox="0 0 28 24" aria-hidden="true" className="shrink-0">
      <rect x="4.5" y="4.5" width="19" height="13.5" rx="4.5" fill="#EA580C" stroke="#FFFFFF" strokeWidth="1.2" />
      <rect x="7.5" y="7" width="13" height="4.8" rx="1.2" fill="#FFEDD5" />
      <circle cx="9" cy="14.7" r="1.4" fill="#FDE047" />
      <circle cx="19" cy="14.7" r="1.4" fill="#FDE047" />
      <circle cx="9" cy="18.6" r="2.1" fill="#1F2937" />
      <circle cx="19" cy="18.6" r="2.1" fill="#1F2937" />
    </svg>
  );
}

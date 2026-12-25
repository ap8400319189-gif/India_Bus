import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CITY_CENTERS, LiveMapPage as LiveMapView } from '../components/LiveMapPage';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { CatalogResponse, LiveFeedHealthSummary } from '../services/transitApi';
import type { CityRecord, GtfsDataset, LatLngTuple, LiveMapFocus } from '../types';

export function LiveMapPage({
  cities,
  dataset,
  catalog,
  liveStatuses,
  backendError,
  defaultLiveFeed,
  sessionAdminKey,
  onFeedSynced,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  catalog: CatalogResponse | null;
  liveStatuses: LiveFeedHealthSummary[];
  backendError: string | null;
  defaultLiveFeed: string;
  sessionAdminKey: string;
  onFeedSynced: () => void;
}) {
  useDocumentTitle('Live Map');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const cityParam = searchParams.get('city')?.trim() || '';

  const initialFocus: LiveMapFocus = useMemo(() => {
    const feedId = cityParam || defaultLiveFeed;
    const preset = CITY_CENTERS[feedId];
    if (preset) {
      return { center: preset.center, zoom: preset.zoom, cityId: feedId };
    }
    const localCity = cities.find((c) => c.id === feedId);
    if (localCity) {
      return { center: localCity.center, zoom: localCity.zoom, cityId: feedId };
    }
    return { center: [22.5937, 78.9629] as LatLngTuple, zoom: 5, cityId: feedId };
  }, [cityParam, defaultLiveFeed, cities]);

  return (
    <LiveMapView
      cities={cities}
      dataset={dataset}
      catalog={catalog}
      liveStatuses={liveStatuses}
      backendError={backendError}
      initialFocus={initialFocus}
      sessionAdminKey={sessionAdminKey}
      onOpenAdmin={() => navigate('/admin')}
      onInspectBackendRoute={(feedId, routeId) =>
        navigate(`/routes/${encodeURIComponent(feedId)}/${encodeURIComponent(routeId)}`)
      }
      onFeedSynced={onFeedSynced}
    />
  );
}

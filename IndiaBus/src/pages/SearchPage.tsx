import { useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BusSearch, todayInIst, type BusSearchPreset } from '../components/BusSearch';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export function SearchPage() {
  useDocumentTitle('All India Bus Search');
  const [searchParams, setSearchParams] = useSearchParams();
  const seqRef = useRef(0);
  const lastKeyRef = useRef('');

  const fromParam = searchParams.get('from')?.trim() || '';
  const toParam = searchParams.get('to')?.trim() || '';
  const dateParam = searchParams.get('date')?.trim() || todayInIst();

  const preset: BusSearchPreset | null = useMemo(() => {
    if (!fromParam || !toParam) return null;
    const key = `${fromParam}|${toParam}|${dateParam}`;
    if (key !== lastKeyRef.current) {
      lastKeyRef.current = key;
      seqRef.current += 1;
    }
    return { from: fromParam, to: toParam, date: dateParam, seq: seqRef.current };
  }, [fromParam, toParam, dateParam]);

  return (
    <BusSearch
      preset={preset}
      onSearchSubmit={({ from, to, date }) => {
        const nextKey = `${from}|${to}|${date}`;
        lastKeyRef.current = nextKey;
        setSearchParams({ from, to, date }, { replace: false });
      }}
    />
  );
}

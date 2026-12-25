import { useEffect } from 'react';

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} — IndiaBus` : 'IndiaBus — Live Public Bus Tracking & Route Explorer';
  }, [title]);
}

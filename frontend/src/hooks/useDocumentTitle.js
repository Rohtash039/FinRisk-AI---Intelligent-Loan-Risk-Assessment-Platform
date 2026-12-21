import { useEffect } from 'react';

export function useDocumentTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title ? `${title} · FinRisk AI` : 'FinRisk AI';
    return () => {
      document.title = previous;
    };
  }, [title]);
}

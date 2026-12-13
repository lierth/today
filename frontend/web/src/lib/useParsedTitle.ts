import { useCallback, useEffect, useRef, useState } from 'react';
import type { QuickAddResult } from '@today/shared';
import { api } from './api';

export function useParsedTitle() {
  const [draft, setDraft] = useState('');
  const [parsed, setParsed] = useState<QuickAddResult | null>(null);
  const latest = useRef<Promise<QuickAddResult> | null>(null);

  function read(text: string) {
    setDraft(text);
    setParsed(null);
    latest.current = null;
  }

  const reading = useCallback(() => {
    if (!draft.trim()) return null;
    if (latest.current) return latest.current;
    const request = api.parse(draft);
    latest.current = request;
    void request.then(
      (result) => {
        if (latest.current === request) setParsed(result);
      },
      () => {
        if (latest.current === request) latest.current = null;
      },
    );
    return request;
  }, [draft]);

  // Saving calls reading immediately, even if the preview timer hasn't fired.
  useEffect(() => {
    if (!draft.trim()) return;
    const timer = window.setTimeout(reading, 180);
    return () => window.clearTimeout(timer);
  }, [draft, reading]);

  return { draft, read, parsed, reading };
}

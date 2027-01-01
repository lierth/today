import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface MobileSubpageChrome {
  title: string;
  backLabel: string;
  onBack: () => void;
  hideBottomBar?: boolean;
}

interface MobileChromeContextValue {
  hasProvider: boolean;
  subpage: MobileSubpageChrome | null;
  setSubpage: (next: MobileSubpageChrome | null) => void;
}

const NOOP_CONTEXT: MobileChromeContextValue = {
  hasProvider: false,
  subpage: null,
  setSubpage: () => {},
};

const MobileChromeContext = createContext<MobileChromeContextValue>(NOOP_CONTEXT);

export function MobileChromeProvider({ children }: { children: ReactNode }) {
  const [subpage, setSubpageState] = useState<MobileSubpageChrome | null>(null);
  const setSubpage = useCallback((next: MobileSubpageChrome | null) => {
    setSubpageState(next);
  }, []);
  const value = useMemo<MobileChromeContextValue>(
    () => ({ hasProvider: true, subpage, setSubpage }),
    [subpage, setSubpage],
  );
  return <MobileChromeContext.Provider value={value}>{children}</MobileChromeContext.Provider>;
}

export function useMobileChrome() {
  return useContext(MobileChromeContext);
}

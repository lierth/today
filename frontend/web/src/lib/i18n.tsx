import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  LANG_STORAGE_KEY,
  buildLanguageCookie,
  dateLocaleTag,
  htmlLangTag,
  interpolate,
  normalizeLanguageMode,
  resolveLocale,
  type LanguageMode,
  type ResolvedLocale,
} from '@today/shared';
import { zh, type MessageKey } from '@/i18n/zh';
import { api } from './api';
import { consumeBootstrapped } from './bootstrap';

export type { LanguageMode, MessageKey, ResolvedLocale };

let enDict: Record<MessageKey, string> | null = null;
let enLoadPromise: Promise<Record<MessageKey, string>> | null = null;
const dictListeners = new Set<() => void>();

function notifyDictReady() {
  dictListeners.forEach((fn) => fn());
}

function loadEnDict(): Promise<Record<MessageKey, string>> {
  if (enDict) return Promise.resolve(enDict);
  if (!enLoadPromise) {
    enLoadPromise = import('@/i18n/en')
      .then((mod) => {
        enDict = mod.en;
        notifyDictReady();
        return mod.en;
      })
      .catch(() => {
        enLoadPromise = null;
        return zh;
      });
  }
  return enLoadPromise;
}

type Params = Record<string, string | number>;

function readStoredMode(): LanguageMode | null {
  try {
    const raw = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (!raw) return null;
    return normalizeLanguageMode(raw);
  } catch {
    return null;
  }
}

function writeStoredMode(mode: LanguageMode) {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors (private browsing / tests).
  }
  if (typeof document !== 'undefined') {
    try {
      document.cookie = buildLanguageCookie(mode);
    } catch {
      // Ignore cookie write errors.
    }
  }
}

function applyHtmlLang(locale: ResolvedLocale) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = htmlLangTag(locale);
  }
}

// Module-level fallback stays 'zh' when no preference is stored so unwrapped unit tests stay stable.
let currentMode: LanguageMode = 'zh';
let currentLocale: ResolvedLocale = 'zh';
let loadedFromServer = false;
let mutationSeq = 0;

export function getCurrentLocale(): ResolvedLocale {
  return currentLocale;
}

export function getCurrentLanguageMode(): LanguageMode {
  return currentMode;
}

export function translate(key: MessageKey, params?: Params, locale?: ResolvedLocale): string {
  const active = locale ?? currentLocale;
  const dict = active === 'en' ? (enDict ?? zh) : zh;
  const template = dict[key] ?? zh[key] ?? key;
  return interpolate(template, params);
}

export function setAppLanguage(mode: LanguageMode, opts?: { persist?: boolean; syncServer?: boolean }) {
  mutationSeq += 1;
  currentMode = mode;
  currentLocale = resolveLocale(mode);
  if (currentLocale === 'en' && !enDict) {
    void loadEnDict();
  }
  applyHtmlLang(currentLocale);
  if (opts?.persist !== false) {
    writeStoredMode(mode);
  }
  if (opts?.syncServer !== false) {
    void api.updateSettings({ language: mode }).catch(() => {
      // Keep optimistic client state if offline or unauthenticated.
    });
  }
}

export function resetI18nForTests() {
  currentMode = 'zh';
  currentLocale = 'zh';
  loadedFromServer = false;
  mutationSeq = 0;
  try {
    window.localStorage.removeItem(LANG_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
  applyHtmlLang('zh');
}

export type TranslateFn = (key: MessageKey, params?: Params) => string;

export interface I18nContextValue {
  mode: LanguageMode;
  locale: ResolvedLocale;
  intlLocale: 'zh-CN' | 'en-US';
  t: TranslateFn;
  setLanguage: (mode: LanguageMode) => void;
  toggleLanguage: () => void;
}

const fallbackContext: I18nContextValue = {
  mode: 'zh',
  locale: 'zh',
  intlLocale: 'zh-CN',
  t: (key, params) => translate(key, params, 'zh'),
  setLanguage: (mode) => setAppLanguage(mode),
  toggleLanguage: () => setAppLanguage('en'),
};

const I18nContext = createContext<I18nContextValue>(fallbackContext);

export function I18nProvider({
  children,
  initialMode,
  syncWithServer = true,
}: {
  children: ReactNode;
  initialMode?: LanguageMode;
  syncWithServer?: boolean;
}) {
  const [mode, setMode] = useState<LanguageMode>(() => {
    const init = initialMode ?? readStoredMode() ?? 'system';
    const resolved = resolveLocale(init);
    currentMode = init;
    currentLocale = resolved;
    applyHtmlLang(resolved);
    return init;
  });

  const locale = useMemo(() => resolveLocale(mode), [mode]);
  const [dictRev, setDictRev] = useState(() => (enDict ? 1 : 0));

  useEffect(() => {
    const onReady = () => setDictRev((n) => n + 1);
    dictListeners.add(onReady);
    if (locale === 'en' && !enDict) {
      void loadEnDict();
    } else if (enDict) {
      setDictRev((n) => (n === 0 ? 1 : n));
    }
    return () => {
      dictListeners.delete(onReady);
    };
  }, [locale]);

  useEffect(() => {
    currentMode = mode;
    currentLocale = locale;
    applyHtmlLang(locale);
  }, [mode, locale]);

  useEffect(() => {
    if (!syncWithServer || loadedFromServer) return;
    loadedFromServer = true;
    const seqAtStart = mutationSeq;
    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    if (path === '/login' || path === '/register') return;

    void (async () => {
      try {
        const [settingsRes, accountRes] = await Promise.allSettled([
          consumeBootstrapped('settings', () => api.settings()),
          consumeBootstrapped('account', () => api.account()),
        ]);
        if (mutationSeq !== seqAtStart) return;
        const serverLang =
          (settingsRes.status === 'fulfilled'
            ? settingsRes.value?.settings?.['language']
            : undefined) ||
          (accountRes.status === 'fulfilled' ? accountRes.value?.language : undefined);
        if (!serverLang) return;
        const nextMode = normalizeLanguageMode(serverLang);
        currentMode = nextMode;
        currentLocale = resolveLocale(nextMode);
        writeStoredMode(nextMode);
        applyHtmlLang(currentLocale);
        setMode(nextMode);
      } catch {
        loadedFromServer = false;
      }
    })();
  }, [syncWithServer]);

  const setLanguage = useCallback(
    (next: LanguageMode) => {
      setAppLanguage(next, { persist: true, syncServer: syncWithServer });
      setMode(next);
    },
    [syncWithServer],
  );

  const toggleLanguage = useCallback(() => {
    const next: LanguageMode = resolveLocale(mode) === 'en' ? 'zh' : 'en';
    setLanguage(next);
  }, [mode, setLanguage]);

  const t = useCallback(
    (key: MessageKey, params?: Params) => translate(key, params, locale),
    // dictRev triggers re-creation once the lazy English chunk finishes loading.
    [locale, dictRev],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      mode,
      locale,
      intlLocale: dateLocaleTag(locale),
      t,
      setLanguage,
      toggleLanguage,
    }),
    [mode, locale, t, setLanguage, toggleLanguage],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

import { derived, get, writable } from 'svelte/store';
import {
  LANG_STORAGE_KEY,
  dateLocaleTag,
  htmlLangTag,
  interpolate,
  normalizeLanguageMode,
  resolveLocale,
  type LanguageMode,
  type ResolvedLocale,
} from '@today/shared';
import { isMyGo } from 'mygo-runtime';
import { Panel } from '../mygo';
import { en } from '../i18n/en';
import { zh, type DesktopMessageKey } from '../i18n/zh';

export type { DesktopMessageKey, LanguageMode, ResolvedLocale };
export { dateLocaleTag };

const DICTS: Record<ResolvedLocale, Record<DesktopMessageKey, string>> = { zh, en };

function isTestMode(): boolean {
  return typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
}

function readInitialMode(): LanguageMode {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved && saved.trim() !== '') {
        return normalizeLanguageMode(saved);
      }
    } catch {
      // Ignore storage access failures.
    }
  }
  // Keep Vitest/jsdom (which reports navigator.language = 'en-US') defaulting to 'zh'
  // unless a test explicitly switches language.
  if (isTestMode()) {
    return 'zh';
  }
  return 'system';
}

function applyHtmlLang(nextLocale: ResolvedLocale) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = htmlLangTag(nextLocale);
  }
}

function persistLocal(mode: LanguageMode) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, mode);
  } catch {
    // Ignore storage access failures.
  }
}

export const langMode = writable<LanguageMode>(readInitialMode());

export const locale = derived(langMode, ($mode): ResolvedLocale => {
  if (typeof window === 'undefined' && $mode === 'system') return 'zh';
  const nav =
    $mode === 'system' && isTestMode()
      ? ''
      : typeof navigator !== 'undefined'
        ? navigator.language
        : '';
  return resolveLocale($mode, nav);
});

export const t = derived(
  locale,
  ($locale) =>
    (key: DesktopMessageKey, params?: Record<string, string | number>): string =>
      interpolate(DICTS[$locale][key] ?? zh[key], params),
);

// Keep <html lang> aligned whenever locale changes.
locale.subscribe((next) => applyHtmlLang(next));

// Sync instantaneously across the tray popover and standalone settings window.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== LANG_STORAGE_KEY) return;
    const next = event.newValue ? normalizeLanguageMode(event.newValue) : isTestMode() ? 'zh' : 'system';
    if (get(langMode) !== next) {
      langMode.set(next);
    }
  });
}

/** Sync the desktop language mode from a server/settings snapshot without echoing a write. */
export function syncLanguageFromSettings(raw?: string | null) {
  if (raw === undefined || raw === null || raw.trim() === '') return;
  const next = normalizeLanguageMode(raw);
  if (get(langMode) === next) return;
  langMode.set(next);
  persistLocal(next);
}

/** Update language immediately (0 ms) and persist to localStorage + Go host when available. */
export async function setLanguage(next: LanguageMode): Promise<void> {
  const mode = normalizeLanguageMode(next);
  langMode.set(mode);
  persistLocal(mode);
  if (isMyGo() && typeof Panel?.setSetting === 'function') {
    try {
      await Panel.setSetting('language', mode);
    } catch {
      // Keep the instant local choice even if background persistence fails.
    }
  }
}

/** Toggle directly between Chinese and English. */
export function toggleLanguage(): Promise<void> {
  return setLanguage(get(locale) === 'en' ? 'zh' : 'en');
}

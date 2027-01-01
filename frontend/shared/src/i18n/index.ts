export type LanguageMode = 'system' | 'zh' | 'en';
export type ResolvedLocale = 'zh' | 'en';

export const LANG_STORAGE_KEY = 'today-lang';
export const LANG_COOKIE_NAME = 'today_lang';

const LANGUAGE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Normalize a stored or server language preference into a valid LanguageMode. */
export function normalizeLanguageMode(raw?: string | null): LanguageMode {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'en' || value.startsWith('en-') || value.startsWith('en_')) {
    return 'en';
  }
  if (value === 'zh' || value.startsWith('zh-') || value.startsWith('zh_')) {
    return 'zh';
  }
  if (value === 'system') {
    return 'system';
  }
  return 'system';
}

/** Resolve a LanguageMode to a concrete locale ('zh' | 'en'). Defaults to 'zh' in SSR/jsdom. */
export function resolveLocale(mode: LanguageMode, navLang?: string): ResolvedLocale {
  if (mode === 'en') return 'en';
  if (mode === 'zh') return 'zh';
  const candidate =
    navLang !== undefined
      ? navLang
      : typeof navigator !== 'undefined' && typeof navigator.language === 'string'
        ? navigator.language
        : '';
  return candidate.trim().toLowerCase().startsWith('en') ? 'en' : 'zh';
}

/** Replace `{key}` placeholders in a translation template. */
export function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return String(params[key]);
    }
    return match;
  });
}

/** Return the BCP-47 tag suitable for Intl / toLocaleDateString formatting. */
export function dateLocaleTag(locale: ResolvedLocale): 'zh-CN' | 'en-US' {
  return locale === 'en' ? 'en-US' : 'zh-CN';
}

/** Return the `<html lang>` attribute tag for the resolved locale. */
export function htmlLangTag(locale: ResolvedLocale): 'zh-CN' | 'en' {
  return locale === 'en' ? 'en' : 'zh-CN';
}

/** Format a persistent language cookie string for SSR/initial paint consistency. */
export function buildLanguageCookie(mode: LanguageMode): string {
  return `${LANG_COOKIE_NAME}=${mode}; Path=/; Max-Age=${LANGUAGE_COOKIE_MAX_AGE}; SameSite=Lax`;
}

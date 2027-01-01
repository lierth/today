/**
 * Shared dual-theme system for Today Web & Mac Desktop:
 * - Slate (light): quiet slate neutral surface with restrained indigo accent
 * - Graphite (dark): deep graphite night surface with zero-glare periwinkle accent
 */

export type UIStyle = 'slate' | 'graphite';
export type AppearanceMode = 'system' | 'light' | 'dark';

export const DEFAULT_APPEARANCE_MODE: AppearanceMode = 'system';
export const DEFAULT_UI_STYLE: UIStyle = 'slate';
export const DEFAULT_LIGHT_STYLE: UIStyle = 'slate';
export const DEFAULT_DARK_STYLE: UIStyle = 'graphite';

export const UI_STYLES: readonly UIStyle[] = ['slate', 'graphite'] as const;
export const APPEARANCE_MODES: readonly AppearanceMode[] = ['system', 'light', 'dark'] as const;

export const SLATE_BG = '#e7e9ee';
export const GRAPHITE_BG = '#101217';

export const TAG_SWATCHES = [
  '#c84b2c',
  '#255d8f',
  '#b57114',
  '#586d64',
  '#1f7a4c',
  '#746c60',
] as const;

export interface UIStyleMeta {
  id: UIStyle;
  name: string;
  shortName: string;
  accent: string;
  bg: string;
  isDark: boolean;
}

export const UI_STYLE_META: Record<UIStyle, UIStyleMeta> = {
  slate: {
    id: 'slate',
    name: 'Slate 静默石板',
    shortName: '浅色',
    accent: '#3250d2',
    bg: SLATE_BG,
    isDark: false,
  },
  graphite: {
    id: 'graphite',
    name: 'Graphite 石墨深空',
    shortName: '深色',
    accent: '#7da8ff',
    bg: GRAPHITE_BG,
    isDark: true,
  },
};

/**
 * Normalizes current and legacy UI style identifiers into the dual-theme set:
 * - plonk / paper / air / slate -> slate
 * - obsidian / graphite -> graphite
 */
export function normalizeUIStyle(raw?: string | null): UIStyle {
  if (raw === 'graphite' || raw === 'obsidian') {
    return 'graphite';
  }
  return 'slate';
}

/**
 * Normalizes current and legacy appearance mode values:
 * - system -> system
 * - light -> light
 * - dark -> dark
 * - fixed + obsidian/graphite -> dark
 * - fixed + plonk/paper/air/slate (or empty) -> light
 */
export function normalizeAppearanceMode(
  raw?: string | null,
  legacyStyle?: string | null,
): AppearanceMode {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  if (raw === 'fixed') {
    return normalizeUIStyle(legacyStyle) === 'graphite' ? 'dark' : 'light';
  }
  return DEFAULT_APPEARANCE_MODE;
}

export interface AppearanceInput {
  mode?: string | null;
  /** Legacy style value used when mode is legacy 'fixed'. */
  fixedStyle?: string | null;
  systemDark: boolean;
}

export interface ResolvedAppearance {
  style: UIStyle;
  isDark: boolean;
}

/**
 * Single source of truth for resolving active UI style + light/dark mode.
 * - light -> slate (light)
 * - dark -> graphite (dark)
 * - system -> slate when OS is light, graphite when OS is dark
 * - legacy fixed + obsidian/graphite -> graphite (dark); fixed + others -> slate (light)
 */
export function resolveAppearance(input: AppearanceInput): ResolvedAppearance {
  const mode = normalizeAppearanceMode(input.mode, input.fixedStyle);
  const isDark = mode === 'dark' || (mode === 'system' && input.systemDark);
  return {
    style: isDark ? 'graphite' : 'slate',
    isDark,
  };
}

/**
 * Returns the page/PWA theme-color hex for Slate (#e7e9ee) or Graphite (#111216).
 */
export function themeColorFor(styleOrDark: UIStyle | boolean, dark?: boolean): string {
  const isDark =
    typeof styleOrDark === 'boolean'
      ? styleOrDark
      : (dark ?? normalizeUIStyle(styleOrDark) === 'graphite');
  return isDark ? GRAPHITE_BG : SLATE_BG;
}

export const THEME_STORAGE_KEY = 'today-theme';
export const UI_STYLE_STORAGE_KEY = 'today-ui-style';
export const UI_STYLE_COOKIE_NAME = 'today_ui_style';
export const UI_DARK_COOKIE_NAME = 'today_ui_dark';

export function buildUIStyleCookie(style: UIStyle, isHttps: boolean): string {
  const base = `${UI_STYLE_COOKIE_NAME}=${normalizeUIStyle(style)}; Max-Age=31536000; Path=/; SameSite=Lax`;
  return isHttps ? `${base}; Secure` : base;
}

export function buildAppearanceCookies(
  style: UIStyle,
  isDark: boolean,
  isHttps: boolean,
): string[] {
  const suffix = `Max-Age=31536000; Path=/; SameSite=Lax${isHttps ? '; Secure' : ''}`;
  return [
    `${UI_STYLE_COOKIE_NAME}=${normalizeUIStyle(style)}; ${suffix}`,
    `${UI_DARK_COOKIE_NAME}=${isDark ? '1' : '0'}; ${suffix}`,
  ];
}

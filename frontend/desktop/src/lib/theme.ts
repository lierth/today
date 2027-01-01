import { writable, get } from 'svelte/store';
import { runThemeRipple, type ThemeRippleOrigin } from '@today/shared/ripple';
import {
  DEFAULT_UI_STYLE,
  normalizeAppearanceMode,
  resolveAppearance,
  THEME_STORAGE_KEY,
  UI_STYLE_STORAGE_KEY,
  type AppearanceMode,
  type UIStyle,
} from '@today/shared/styles';
import { Panel, type Prefs } from '../mygo';
import { isMyGo, onPreferences, preferences } from 'mygo-runtime';

export type ThemeChoice = AppearanceMode;
export type { AppearanceMode, ThemeRippleOrigin, UIStyle };

function readInitialMode(): AppearanceMode {
  if (typeof window === 'undefined') return 'system';
  try {
    return normalizeAppearanceMode(
      window.localStorage.getItem(THEME_STORAGE_KEY),
      window.localStorage.getItem(UI_STYLE_STORAGE_KEY),
    );
  } catch {
    return 'system';
  }
}

export const theme = writable<AppearanceMode>(readInitialMode());
/** Effective resolved style currently rendered on screen ('slate' | 'graphite'). */
export const uiStyle = writable<UIStyle>(DEFAULT_UI_STYLE);
/** Effective resolved dark-mode state currently rendered on screen. */
export const isDark = writable<boolean>(false);
export const colorBlind = writable(false);

const darkQuery =
  typeof window === 'undefined' ? null : window.matchMedia('(prefers-color-scheme: dark)');

let suppressApply = false;
const SYSTEM_ORIGIN_TTL_MS = 1800;
const LOCAL_THEME_GUARD_MS = 2000;
let pendingSystemOrigin: { origin: ThemeRippleOrigin; expiresAt: number } | null = null;
let themeMutationSeq = 0;
let themeSavingCount = 0;
let lastLocalThemeChangeAt = 0;

function isLocalThemeGuardActive(): boolean {
  return (
    themeSavingCount > 0 ||
    (lastLocalThemeChangeAt > 0 && Date.now() - lastLocalThemeChangeAt < LOCAL_THEME_GUARD_MS)
  );
}

function consumePendingSystemOrigin(): ThemeRippleOrigin {
  if (!pendingSystemOrigin) return null;
  const { origin, expiresAt } = pendingSystemOrigin;
  pendingSystemOrigin = null;
  return Date.now() <= expiresAt ? origin : null;
}

function saveLocal(key: string, value: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function computeResolved(mode: AppearanceMode = get(theme)) {
  return resolveAppearance({
    mode,
    systemDark: darkQuery?.matches ?? false,
  });
}

function applyAll() {
  if (suppressApply || typeof document === 'undefined') return;
  const resolved = computeResolved();
  uiStyle.set(resolved.style);
  isDark.set(resolved.isDark);
  document.documentElement.dataset.style = resolved.style;
  document.documentElement.dataset.theme = resolved.isDark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', resolved.isDark);
  document.documentElement.style.colorScheme = resolved.isDark ? 'dark' : 'light';
}

function commitWithRipple(mutate: () => void, origin?: ThemeRippleOrigin) {
  const before = computeResolved();
  suppressApply = true;
  try {
    mutate();
  } finally {
    suppressApply = false;
  }
  const after = computeResolved();
  const changed = before.style !== after.style || before.isDark !== after.isDark;
  if (changed && origin !== undefined) {
    runThemeRipple(() => applyAll(), origin);
  } else {
    applyAll();
  }
}

export function startTheme(initial?: AppearanceMode) {
  if (initial) {
    suppressApply = true;
    theme.set(normalizeAppearanceMode(initial));
    suppressApply = false;
  }
  applyAll();
  const onChange = () => {
    if (get(theme) !== 'system') return;
    const next = computeResolved('system');
    const changed = next.style !== get(uiStyle) || next.isDark !== get(isDark);
    if (!changed) return;
    const origin = consumePendingSystemOrigin();
    runThemeRipple(() => applyAll(), origin);
  };
  darkQuery?.addEventListener('change', onChange);
  const unsub = theme.subscribe(() => applyAll());
  return () => {
    darkQuery?.removeEventListener('change', onChange);
    unsub();
  };
}

export async function setTheme(next: ThemeChoice, origin?: ThemeRippleOrigin): Promise<void> {
  const mode = normalizeAppearanceMode(next);
  const previous = get(theme);
  const before = computeResolved();
  const after = computeResolved(mode);
  const willChangeNow = before.style !== after.style || before.isDark !== after.isDark;
  if (mode === 'system' && origin !== undefined && !willChangeNow) {
    pendingSystemOrigin = { origin, expiresAt: Date.now() + SYSTEM_ORIGIN_TTL_MS };
  } else {
    pendingSystemOrigin = null;
  }
  themeMutationSeq++;
  themeSavingCount++;
  lastLocalThemeChangeAt = Date.now();
  commitWithRipple(() => {
    theme.set(mode);
    saveLocal(THEME_STORAGE_KEY, mode);
    saveLocal(UI_STYLE_STORAGE_KEY, after.style);
  }, origin);
  try {
    await Panel.setSetting('theme', mode);
  } catch (err) {
    commitWithRipple(() => {
      theme.set(previous);
      saveLocal(THEME_STORAGE_KEY, previous);
    });
    throw err;
  } finally {
    themeSavingCount--;
    lastLocalThemeChangeAt = Date.now();
  }
}

/** One-tap light/dark toggle anchored at the click point with 1050ms water ripple. */
export async function toggleTheme(origin?: ThemeRippleOrigin): Promise<void> {
  const next: AppearanceMode = get(isDark) ? 'light' : 'dark';
  await setTheme(next, origin);
}

export function watchAccessibility() {
  if (typeof window === 'undefined') return;
  const applyOpaque = (reduce: boolean) => {
    document.documentElement.dataset.opaque = reduce ? 'true' : 'false';
  };
  if (!isMyGo()) return;
  applyOpaque(preferences().reduceTransparency);
  return onPreferences((p) => applyOpaque(p.reduceTransparency));
}

export async function loadPrefs(): Promise<Prefs | null> {
  if (!isMyGo()) return null;
  const skipBefore = isLocalThemeGuardActive();
  const seqBefore = themeMutationSeq;
  try {
    const prefs = await Panel.prefs();
    colorBlind.set(prefs.color_blind);
    if (skipBefore || isLocalThemeGuardActive() || themeMutationSeq !== seqBefore) {
      return prefs;
    }
    const mode = normalizeAppearanceMode(prefs.theme, prefs.ui_style);
    const resolved = computeResolved(mode);
    if (
      mode === get(theme) &&
      resolved.style === get(uiStyle) &&
      resolved.isDark === get(isDark)
    ) {
      return prefs;
    }
    commitWithRipple(() => {
      theme.set(mode);
      saveLocal(THEME_STORAGE_KEY, mode);
      saveLocal(UI_STYLE_STORAGE_KEY, resolved.style);
    });
    return prefs;
  } catch {
    return null;
  }
}

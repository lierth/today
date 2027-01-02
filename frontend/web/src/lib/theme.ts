import { useEffect, useState } from 'react';
import { runThemeRipple, type ThemeRippleOrigin } from '@today/shared/ripple';
import {
  buildAppearanceCookies,
  normalizeAppearanceMode,
  resolveAppearance,
  THEME_STORAGE_KEY,
  themeColorFor,
  UI_STYLE_STORAGE_KEY,
  type AppearanceMode,
  type UIStyle,
} from '@today/shared/styles';
import { api } from './api';
import { consumeBootstrapped } from './bootstrap';

export type ThemeChoice = AppearanceMode;
export type { AppearanceMode, ThemeRippleOrigin, UIStyle };

interface AppearanceState {
  mode: AppearanceMode;
}

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

function ensureColorSchemeMeta() {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  return meta;
}

function setThemeColorMetas(bg: string) {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.setAttribute('content', bg);
    document.head.appendChild(meta);
    return;
  }
  metas.forEach((meta) => meta.setAttribute('content', bg));
}

function readStoredState(): AppearanceState {
  if (typeof window === 'undefined') {
    return { mode: 'system' };
  }
  try {
    return {
      mode: normalizeAppearanceMode(
        window.localStorage.getItem(THEME_STORAGE_KEY),
        window.localStorage.getItem(UI_STYLE_STORAGE_KEY),
      ),
    };
  } catch {
    return { mode: 'system' };
  }
}

function persistStateLocally(
  state: AppearanceState,
  resolved: { style: UIStyle; isDark: boolean },
) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, state.mode);
    window.localStorage.setItem(UI_STYLE_STORAGE_KEY, resolved.style);
  } catch {
    // ignore storage failures
  }
  try {
    const cookies = buildAppearanceCookies(
      resolved.style,
      resolved.isDark,
      window.location.protocol === 'https:',
    );
    for (const c of cookies) document.cookie = c;
  } catch {
    // ignore cookie failures
  }
}

function resolveState(state: AppearanceState) {
  const sysDark = typeof window !== 'undefined' ? darkQuery().matches : false;
  return resolveAppearance({
    mode: state.mode,
    systemDark: sysDark,
  });
}

function writeDomAppearance(state: AppearanceState) {
  const root = document.documentElement;
  const resolved = resolveState(state);
  const modeLabel = resolved.isDark ? 'dark' : 'light';
  const bg = themeColorFor(resolved.style, resolved.isDark);
  root.dataset['style'] = resolved.style;
  root.dataset['theme'] = modeLabel;
  root.classList.toggle('dark', resolved.isDark);
  root.style.colorScheme = modeLabel;
  root.style.backgroundColor = bg;
  if (document.body) {
    document.body.style.backgroundColor = bg;
  }
  ensureColorSchemeMeta().setAttribute('content', modeLabel);
  setThemeColorMetas(bg);
  persistStateLocally(state, resolved);
  return resolved;
}

export function applyAppearance(state: AppearanceState) {
  const apply = () => writeDomAppearance(state);
  apply();
  const media = darkQuery();
  media.addEventListener('change', apply);
  return () => media.removeEventListener('change', apply);
}

let currentState: AppearanceState = readStoredState();
let loaded = false;
const listeners = new Set<(next: AppearanceState) => void>();

function publishState(next: AppearanceState, origin?: ThemeRippleOrigin) {
  const before = resolveState(currentState);
  const after = resolveState(next);
  const visualChanged = before.style !== after.style || before.isDark !== after.isDark;
  currentState = next;

  const commit = () => {
    if (typeof document !== 'undefined') {
      writeDomAppearance(next);
    }
    for (const listener of listeners) listener(next);
  };

  if (visualChanged && origin !== undefined) {
    runThemeRipple(commit, origin);
  } else {
    commit();
  }
}

async function loadAppearanceOnce() {
  if (loaded) return;
  loaded = true;
  try {
    const [account, settings] = await Promise.allSettled([
      consumeBootstrapped('account', () => api.account()),
      consumeBootstrapped('settings', () => api.settings()),
    ]);
    const s = settings.status === 'fulfilled' ? settings.value?.settings : undefined;
    const rawTheme =
      s?.['theme'] || (account.status === 'fulfilled' ? account.value?.theme : undefined);
    const legacyStyle = s?.['ui_style'];
    if (rawTheme) {
      publishState({ mode: normalizeAppearanceMode(rawTheme, legacyStyle) });
    }
  } catch {
    loaded = false;
  }
}

export function useTheme() {
  const [state, setState] = useState<AppearanceState>(currentState);

  useEffect(() => {
    listeners.add(setState);
    setState(currentState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  useEffect(() => {
    void loadAppearanceOnce();
  }, []);

  useEffect(() => applyAppearance(state), [state]);

  const resolved = resolveState(state);

  const setMode = async (nextMode: AppearanceMode, origin?: ThemeRippleOrigin) => {
    const mode = normalizeAppearanceMode(nextMode);
    const prev = currentState;
    const next: AppearanceState = { mode };
    publishState(next, origin ?? null);
    try {
      await api.updateSettings({ theme: mode });
    } catch {
      publishState(prev);
    }
  };

  const toggleTheme = async (origin?: ThemeRippleOrigin) => {
    const nextMode: AppearanceMode = resolved.isDark ? 'light' : 'dark';
    await setMode(nextMode, origin);
  };

  return {
    mode: state.mode,
    style: resolved.style,
    isDark: resolved.isDark,
    setMode,
    toggleTheme,
    // Backward-compatible aliases
    theme: state.mode,
    save: setMode,
  };
}

export function useUIStyle() {
  const { style, mode, isDark, setMode, toggleTheme } = useTheme();
  return { style, mode, isDark, setMode, toggleTheme };
}

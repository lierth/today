import { describe, expect, it } from 'vitest';
import {
  buildAppearanceCookies,
  GRAPHITE_BG,
  normalizeAppearanceMode,
  normalizeUIStyle,
  resolveAppearance,
  SLATE_BG,
  themeColorFor,
} from '@today/shared/styles';

describe('dual-theme appearance resolution (Slate / Graphite)', () => {
  it('follows OS preference in system mode (Slate light / Graphite dark)', () => {
    expect(resolveAppearance({ mode: 'system', systemDark: false })).toEqual({
      style: 'slate',
      isDark: false,
    });
    expect(resolveAppearance({ mode: 'system', systemDark: true })).toEqual({
      style: 'graphite',
      isDark: true,
    });
  });

  it('honors explicit light and dark modes regardless of OS preference', () => {
    expect(resolveAppearance({ mode: 'light', systemDark: true })).toEqual({
      style: 'slate',
      isDark: false,
    });
    expect(resolveAppearance({ mode: 'dark', systemDark: false })).toEqual({
      style: 'graphite',
      isDark: true,
    });
  });

  it('maps legacy fixed + obsidian/graphite to dark and fixed + plonk/paper/air/slate to light', () => {
    expect(normalizeAppearanceMode('fixed', 'obsidian')).toBe('dark');
    expect(normalizeAppearanceMode('fixed', 'graphite')).toBe('dark');
    expect(normalizeAppearanceMode('fixed', 'plonk')).toBe('light');
    expect(normalizeAppearanceMode('fixed', 'paper')).toBe('light');
    expect(normalizeAppearanceMode('fixed', 'air')).toBe('light');
    expect(normalizeAppearanceMode('fixed', 'slate')).toBe('light');
    expect(normalizeAppearanceMode('fixed', null)).toBe('light');

    expect(resolveAppearance({ mode: 'fixed', fixedStyle: 'obsidian', systemDark: false })).toEqual(
      {
        style: 'graphite',
        isDark: true,
      },
    );
    expect(resolveAppearance({ mode: 'fixed', fixedStyle: 'graphite', systemDark: false })).toEqual(
      {
        style: 'graphite',
        isDark: true,
      },
    );
    expect(resolveAppearance({ mode: 'fixed', fixedStyle: 'plonk', systemDark: true })).toEqual({
      style: 'slate',
      isDark: false,
    });
    expect(resolveAppearance({ mode: 'fixed', fixedStyle: 'paper', systemDark: true })).toEqual({
      style: 'slate',
      isDark: false,
    });
    expect(resolveAppearance({ mode: 'fixed', fixedStyle: 'air', systemDark: true })).toEqual({
      style: 'slate',
      isDark: false,
    });
  });

  it('maps legacy UI style ids to slate or graphite', () => {
    expect(normalizeUIStyle('plonk')).toBe('slate');
    expect(normalizeUIStyle('paper')).toBe('slate');
    expect(normalizeUIStyle('air')).toBe('slate');
    expect(normalizeUIStyle('slate')).toBe('slate');
    expect(normalizeUIStyle('invalid')).toBe('slate');
    expect(normalizeUIStyle('obsidian')).toBe('graphite');
    expect(normalizeUIStyle('graphite')).toBe('graphite');
  });

  it('returns Slate (#e7e9ee) and Graphite (#101217) theme colors and appearance cookies', () => {
    expect(themeColorFor('slate', false)).toBe(SLATE_BG);
    expect(themeColorFor('graphite', true)).toBe(GRAPHITE_BG);
    expect(themeColorFor(false)).toBe('#e7e9ee');
    expect(themeColorFor(true)).toBe('#101217');

    expect(buildAppearanceCookies('graphite', true, true)).toEqual([
      'today_ui_style=graphite; Max-Age=31536000; Path=/; SameSite=Lax; Secure',
      'today_ui_dark=1; Max-Age=31536000; Path=/; SameSite=Lax; Secure',
    ]);
    expect(buildAppearanceCookies('slate', false, false)).toEqual([
      'today_ui_style=slate; Max-Age=31536000; Path=/; SameSite=Lax',
      'today_ui_dark=0; Max-Age=31536000; Path=/; SameSite=Lax',
    ]);
  });
});

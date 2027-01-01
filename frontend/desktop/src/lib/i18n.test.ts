import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { LANG_STORAGE_KEY } from '@today/shared';
import { en } from '../i18n/en';
import { zh, type DesktopMessageKey } from '../i18n/zh';

const { setSetting } = vi.hoisted(() => ({
  setSetting: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('mygo-runtime', () => ({ isMyGo: () => true }));
vi.mock('../mygo', () => ({
  Panel: { setSetting },
}));

describe('desktop i18n', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setSetting.mockClear();
  });

  it('keeps zh and en dictionaries 100% aligned with non-empty values', () => {
    const zhKeys = Object.keys(zh) as DesktopMessageKey[];
    const enKeys = Object.keys(en);
    expect(enKeys.sort()).toEqual([...zhKeys].sort());
    for (const k of zhKeys) {
      expect(zh[k].length).toBeGreaterThan(0);
      expect(en[k].length).toBeGreaterThan(0);
    }
  });

  it('updates locale, localStorage, document lang, and persists via Panel.setSetting', async () => {
    const { langMode, locale, t, setLanguage, toggleLanguage, syncLanguageFromSettings } =
      await import('./i18n');

    expect(get(locale)).toBe('zh');
    expect(document.documentElement.lang).toBe('zh-CN');

    await setLanguage('en');
    expect(get(langMode)).toBe('en');
    expect(get(locale)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(window.localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');
    expect(get(t)('app.tabInbox')).toBe('Inbox');
    expect(get(t)('app.doneSection', { count: 3 })).toBe('Done · 3');
    expect(setSetting).toHaveBeenCalledWith('language', 'en');

    await toggleLanguage();
    expect(get(locale)).toBe('zh');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(get(t)('app.tabInbox')).toBe('收集箱');

    // syncLanguageFromSettings applies server values without triggering a write-back.
    setSetting.mockClear();
    syncLanguageFromSettings('en');
    expect(get(locale)).toBe('en');
    expect(setSetting).not.toHaveBeenCalled();

    // Storage event keeps tray popover and settings window synchronized.
    window.dispatchEvent(
      new StorageEvent('storage', { key: LANG_STORAGE_KEY, newValue: 'zh' }),
    );
    expect(get(locale)).toBe('zh');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  LANG_STORAGE_KEY,
  dateLocaleTag,
  htmlLangTag,
  interpolate,
  normalizeLanguageMode,
  resolveLocale,
} from '@today/shared';
import { en } from '@/i18n/en';
import { zh, type MessageKey } from '@/i18n/zh';
import { formatUserError, ApiRequestError } from './api';
import {
  I18nProvider,
  getCurrentLocale,
  resetI18nForTests,
  setAppLanguage,
  translate,
  useI18n,
} from './i18n';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      updateSettings: vi.fn().mockResolvedValue({ settings: {} }),
      settings: vi.fn().mockResolvedValue({ settings: {} }),
      account: vi.fn().mockResolvedValue({ theme: 'system', has_password: true }),
    },
  };
});

function Probe() {
  const { mode, locale, intlLocale, t, toggleLanguage, setLanguage } = useI18n();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="locale">{locale}</span>
      <span data-testid="intl">{intlLocale}</span>
      <span data-testid="label">{t('nav.today')}</span>
      <span data-testid="count">{t('common.itemsCount', { count: 3 })}</span>
      <button type="button" onClick={toggleLanguage}>
        toggle
      </button>
      <button type="button" onClick={() => setLanguage('en')}>
        force-en
      </button>
      <button type="button" onClick={() => setLanguage('zh')}>
        force-zh
      </button>
    </div>
  );
}

describe('shared i18n helpers', () => {
  it('normalizes language modes and resolves locales accurately', () => {
    expect(normalizeLanguageMode('en-US')).toBe('en');
    expect(normalizeLanguageMode('zh-CN')).toBe('zh');
    expect(normalizeLanguageMode('system')).toBe('system');
    expect(normalizeLanguageMode('')).toBe('system');

    expect(resolveLocale('zh', 'en-US')).toBe('zh');
    expect(resolveLocale('en', 'zh-CN')).toBe('en');
    expect(resolveLocale('system', 'en-GB')).toBe('en');
    expect(resolveLocale('system', 'zh-Hans')).toBe('zh');
    expect(resolveLocale('system', '')).toBe('zh');

    expect(dateLocaleTag('zh')).toBe('zh-CN');
    expect(dateLocaleTag('en')).toBe('en-US');
    expect(htmlLangTag('zh')).toBe('zh-CN');
    expect(htmlLangTag('en')).toBe('en');
  });

  it('interpolates placeholders and preserves unknown tokens', () => {
    expect(interpolate('已完成 {done}/{total}', { done: 2, total: 5 })).toBe('已完成 2/5');
    expect(interpolate('Hello {name} {missing}', { name: 'Today' })).toBe('Hello Today {missing}');
  });
});

describe('dictionary completeness', () => {
  it('en dictionary covers every key in zh with non-empty values', () => {
    const zhKeys = Object.keys(zh) as MessageKey[];
    const enKeys = Object.keys(en);
    expect(enKeys.length).toBe(zhKeys.length);
    for (const key of zhKeys) {
      expect(typeof en[key]).toBe('string');
      expect(en[key].trim().length, `empty en translation for ${key}`).toBeGreaterThan(0);
    }
  });
});

describe('I18nProvider and runtime switching', () => {
  afterEach(() => {
    resetI18nForTests();
  });

  it('defaults safely to zh outside Provider so existing unit tests remain unaffected', () => {
    render(<Probe />);
    expect(screen.getByTestId('locale').textContent).toBe('zh');
    expect(screen.getByTestId('label').textContent).toBe('今天');
    expect(screen.getByTestId('count').textContent).toBe('3 项');
    expect(getCurrentLocale()).toBe('zh');
  });

  it('switches locale, updates document.documentElement.lang, localStorage, and non-React helpers', async () => {
    render(
      <I18nProvider initialMode="zh" syncWithServer={false}>
        <Probe />
      </I18nProvider>,
    );

    expect(document.documentElement.lang).toBe('zh-CN');
    expect(screen.getByTestId('label').textContent).toBe('今天');
    expect(formatUserError(new ApiRequestError(404, 'not found'))).toContain('不存在');

    fireEvent.click(screen.getByText('toggle'));
    await waitFor(() => {
      expect(screen.getByTestId('label').textContent).toBe('Today');
    });
    expect(screen.getByTestId('mode').textContent).toBe('en');
    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(screen.getByTestId('intl').textContent).toBe('en-US');
    expect(screen.getByTestId('count').textContent).toBe('3 items');
    expect(document.documentElement.lang).toBe('en');
    expect(window.localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');
    expect(translate('nav.inbox')).toBe('Inbox');
    expect(formatUserError(new ApiRequestError(404, 'not found'))).toContain('does not exist');

    fireEvent.click(screen.getByText('force-zh'));
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(screen.getByTestId('label').textContent).toBe('今天');

    setAppLanguage('en', { persist: false, syncServer: false });
    expect(getCurrentLocale()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });
});

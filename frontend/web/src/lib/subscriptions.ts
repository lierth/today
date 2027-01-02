import type {
  SubCategory,
  SubCurrency,
  SubCycle,
  Subscription,
} from '@today/shared';
import type { MessageKey } from './i18n';

export const SUB_CURRENCY_SYMBOL: Record<SubCurrency, string> = {
  CNY: '¥',
  USD: '$',
  HKD: 'HK$',
  EUR: '€',
  JPY: '¥',
};

export const SUB_CURRENCIES: SubCurrency[] = ['CNY', 'USD', 'HKD', 'EUR', 'JPY'];

export const SUB_CYCLES: SubCycle[] = [
  'weekly',
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
  'once',
];

export const SUB_CATEGORIES: SubCategory[] = [
  'ai',
  'cloud',
  'media',
  'tools',
  'membership',
  'other',
];

export const SUB_CYCLE_LABEL_KEY: Record<SubCycle, MessageKey> = {
  weekly: 'subs.cycleWeekly',
  monthly: 'subs.cycleMonthly',
  quarterly: 'subs.cycleQuarterly',
  semiannual: 'subs.cycleSemiannual',
  yearly: 'subs.cycleYearly',
  once: 'subs.cycleOnce',
};

export const SUB_CYCLE_SHORT_KEY: Record<SubCycle, MessageKey> = {
  weekly: 'subs.cycleShortWeekly',
  monthly: 'subs.cycleShortMonthly',
  quarterly: 'subs.cycleShortQuarterly',
  semiannual: 'subs.cycleShortSemiannual',
  yearly: 'subs.cycleShortYearly',
  once: 'subs.cycleShortOnce',
};

export const SUB_CATEGORY_LABEL_KEY: Record<SubCategory, MessageKey> = {
  ai: 'subs.catAi',
  cloud: 'subs.catCloud',
  media: 'subs.catMedia',
  tools: 'subs.catTools',
  membership: 'subs.catMembership',
  other: 'subs.catOther',
};

export interface SubPreset {
  id: string;
  name: string;
  amount: string;
  currency: SubCurrency;
  cycle: SubCycle;
  category: SubCategory;
  icon?: string;
  remind_days_before: number;
  manage_url?: string;
}

export const SUB_PRESETS: SubPreset[] = [
  {
    id: 'icloud',
    name: 'iCloud+',
    amount: '21',
    currency: 'CNY',
    cycle: 'monthly',
    category: 'cloud',
    icon: 'icloud',
    remind_days_before: 3,
    manage_url: 'https://www.icloud.com',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT Plus',
    amount: '20',
    currency: 'USD',
    cycle: 'monthly',
    category: 'ai',
    icon: 'chatgpt',
    remind_days_before: 3,
    manage_url: 'https://chatgpt.com',
  },
  {
    id: 'claude',
    name: 'Claude Pro',
    amount: '20',
    currency: 'USD',
    cycle: 'monthly',
    category: 'ai',
    icon: 'claude',
    remind_days_before: 3,
    manage_url: 'https://claude.ai',
  },
  {
    id: 'apple-music',
    name: 'Apple Music',
    amount: '11',
    currency: 'CNY',
    cycle: 'monthly',
    category: 'media',
    icon: 'apple-music',
    remind_days_before: 3,
  },
  {
    id: 'aliyun',
    name: '阿里云',
    amount: '99',
    currency: 'CNY',
    cycle: 'yearly',
    category: 'cloud',
    icon: 'aliyun',
    remind_days_before: 7,
    manage_url: 'https://www.aliyun.com',
  },
];

export function formatSubAmount(amountCents: number, currency: SubCurrency = 'CNY'): string {
  const symbol = SUB_CURRENCY_SYMBOL[currency] ?? '¥';
  const value = (Number.isFinite(amountCents) ? amountCents : 0) / 100;
  const isWhole = Math.abs(value - Math.round(value)) < 0.001;
  const num = value.toLocaleString('en-US', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
  return `${symbol}${num}`;
}

export function formatCnyCompact(cents: number): string {
  const val = (Number.isFinite(cents) ? cents : 0) / 100;
  const rounded = Math.abs(val - Math.round(val)) < 0.05 ? Math.round(val) : Number(val.toFixed(1));
  return `¥${rounded.toLocaleString('en-US')}`;
}

export function safeManageUrl(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

function addMonthsClamped(year: number, month: number, day: number, months: number): string {
  const total = year * 12 + (month - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(day, lastDay);
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

function addDaysIso(dateStr: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

/**
 * Projects upcoming renewal dates for the 3-year timeline without spamming
 * weekly/monthly items (caps weekly/monthly to current effective_date + 2 periods).
 */
export function projectSubscriptionDates(sub: Subscription, from: string, to: string): string[] {
  if (sub.status !== 'active') return [];
  const base = sub.effective_date || sub.next_date;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(base);
  if (!m) return [];
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);

  const out: string[] = [];
  const pushIfInRange = (iso: string | null) => {
    if (iso && iso >= from && iso <= to && !out.includes(iso)) {
      out.push(iso);
    }
  };

  if (sub.cycle === 'once') {
    pushIfInRange(base);
    return out;
  }

  if (sub.cycle === 'weekly') {
    for (let i = 0; i < 3; i++) {
      pushIfInRange(addDaysIso(base, i * 7));
    }
    return out;
  }

  if (sub.cycle === 'monthly') {
    for (let i = 0; i < 3; i++) {
      pushIfInRange(addMonthsClamped(y, mo, d, i));
    }
    return out;
  }

  const stepMonths = sub.cycle === 'quarterly' ? 3 : sub.cycle === 'semiannual' ? 6 : 12;
  for (let i = 0; i < 16; i++) {
    const next = addMonthsClamped(y, mo, d, i * stepMonths);
    if (next > to) break;
    pushIfInRange(next);
  }
  return out;
}

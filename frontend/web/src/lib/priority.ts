import type { Item, Priority, QuadrantKey } from '@today/shared';
import { translate } from './i18n';

export interface QuadrantMeta {
  key: QuadrantKey;
  code: string;
  label: string;
  shortLabel: string;
  hint: string;
  colorVar: string;
  softVar: string;
  important: boolean;
  urgent: boolean;
  priority: Priority;
}

export const QUADRANT_META: Record<QuadrantKey, QuadrantMeta> = {
  q1: {
    key: 'q1',
    code: 'Q1',
    get label() {
      return translate('quadrant.q1.label');
    },
    get shortLabel() {
      return translate('quadrant.q1.label');
    },
    get hint() {
      return translate('quadrant.q1.hint');
    },
    colorVar: 'var(--q1)',
    softVar: 'var(--q1-soft)',
    important: true,
    urgent: true,
    priority: 3,
  },
  q2: {
    key: 'q2',
    code: 'Q2',
    get label() {
      return translate('quadrant.q2.label');
    },
    get shortLabel() {
      return translate('quadrant.q2.label');
    },
    get hint() {
      return translate('quadrant.q2.hint');
    },
    colorVar: 'var(--q2)',
    softVar: 'var(--q2-soft)',
    important: true,
    urgent: false,
    priority: 2,
  },
  q3: {
    key: 'q3',
    code: 'Q3',
    get label() {
      return translate('quadrant.q3.label');
    },
    get shortLabel() {
      return translate('quadrant.q3.label');
    },
    get hint() {
      return translate('quadrant.q3.hint');
    },
    colorVar: 'var(--q3)',
    softVar: 'var(--q3-soft)',
    important: false,
    urgent: true,
    priority: 1,
  },
  q4: {
    key: 'q4',
    code: 'Q4',
    get label() {
      return translate('quadrant.q4.label');
    },
    get shortLabel() {
      return translate('quadrant.q4.label');
    },
    get hint() {
      return translate('quadrant.q4.hint');
    },
    colorVar: 'var(--q4)',
    softVar: 'var(--q4-soft)',
    important: false,
    urgent: false,
    priority: 0,
  },
};

export const QUADRANT_ORDER: QuadrantKey[] = ['q1', 'q2', 'q3', 'q4'];

export interface PriorityOption {
  value: Priority;
  label: string;
  longLabel: string;
  colorVar: string;
  softVar: string;
}

export const PRIORITY_OPTIONS: PriorityOption[] = [
  {
    value: 0,
    get label() {
      return translate('priority.0.short');
    },
    get longLabel() {
      return translate('priority.0.long');
    },
    colorVar: 'var(--q4)',
    softVar: 'var(--q4-soft)',
  },
  {
    value: 1,
    get label() {
      return translate('priority.1.short');
    },
    get longLabel() {
      return translate('priority.1.long');
    },
    colorVar: 'var(--q3)',
    softVar: 'var(--q3-soft)',
  },
  {
    value: 2,
    get label() {
      return translate('priority.2.short');
    },
    get longLabel() {
      return translate('priority.2.long');
    },
    colorVar: 'var(--q2)',
    softVar: 'var(--q2-soft)',
  },
  {
    value: 3,
    get label() {
      return translate('priority.3.short');
    },
    get longLabel() {
      return translate('priority.3.long');
    },
    colorVar: 'var(--q1)',
    softVar: 'var(--q1-soft)',
  },
];

export const PRIORITY_OPTIONS_DESC: PriorityOption[] = [...PRIORITY_OPTIONS].reverse();

export const PRIORITY_COLOR_VAR: Record<Priority, string> = {
  3: 'var(--q1)',
  2: 'var(--q2)',
  1: 'var(--q3)',
  0: 'var(--q4)',
};

export const PRIORITY_BORDER_VAR: Record<Priority, string> = {
  3: 'var(--q1)',
  2: 'var(--q2)',
  1: 'var(--q3)',
  0: 'var(--line-strong)',
};

export function itemQuadrant(item: Pick<Item, 'important' | 'urgent' | 'priority'>): QuadrantKey {
  if (item.important !== undefined || item.urgent !== undefined) {
    const imp = Boolean(item.important);
    const urg = Boolean(item.urgent);
    if (imp && urg) return 'q1';
    if (imp && !urg) return 'q2';
    if (!imp && urg) return 'q3';
    return 'q4';
  }
  const p = item.priority ?? 0;
  if (p >= 3) return 'q1';
  if (p === 2) return 'q2';
  if (p === 1) return 'q3';
  return 'q4';
}

export function effectivePriority(item: Pick<Item, 'important' | 'urgent' | 'priority'>): Priority {
  if (item.priority !== undefined) return item.priority;
  return QUADRANT_META[itemQuadrant(item)].priority;
}

export function flagsForQuadrant(key: QuadrantKey): {
  important: boolean;
  urgent: boolean;
  priority: Priority;
} {
  const m = QUADRANT_META[key];
  return { important: m.important, urgent: m.urgent, priority: m.priority };
}

export function flagsForPriority(priority: Priority): {
  important: boolean;
  urgent: boolean;
  priority: Priority;
} {
  if (priority >= 3) return { important: true, urgent: true, priority: 3 };
  if (priority === 2) return { important: true, urgent: false, priority: 2 };
  if (priority === 1) return { important: false, urgent: true, priority: 1 };
  return { important: false, urgent: false, priority: 0 };
}

export function subtaskProgress(
  item: Pick<Item, 'subtasks'>,
): { done: number; total: number } | null {
  const list = item.subtasks;
  if (!list || list.length === 0) return null;
  const done = list.filter((s) => s.done).length;
  return { done, total: list.length };
}

export function formatReminderShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

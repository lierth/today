import type { Habit } from '@today/shared';
import { translate } from './i18n';
import { isoDate } from './schedule';

export const STREAK_MILESTONES = [3, 7, 14, 21, 30, 50, 100, 365] as const;

export function isStreakMilestone(streak: number): boolean {
  return (STREAK_MILESTONES as readonly number[]).includes(streak);
}

export function getDayClearMessage(opts: {
  doneCount: number;
  cancelCount: number;
  hour?: number;
  hasOnlineDevice?: boolean;
}): { title: string; detail: string } {
  const { doneCount, cancelCount, hasOnlineDevice } = opts;
  if (doneCount === 0 && cancelCount > 0) {
    return {
      title: translate('delight.clearedAllTitle'),
      detail: translate('delight.clearedAllDetail'),
    };
  }
  const hour = opts.hour ?? new Date().getHours();
  const title =
    hour < 12
      ? translate('delight.clearedMorning')
      : hour < 18
        ? translate('delight.clearedAfternoon')
        : translate('delight.clearedEvening');
  const detail = hasOnlineDevice
    ? translate('delight.clearedDetailSynced', { count: doneCount })
    : translate('delight.clearedDetail', { count: doneCount });
  return { title, detail };
}

export function getTodayEmptySubtitle(hour?: number): string {
  const h = hour ?? new Date().getHours();
  if (h < 11) {
    return translate('delight.emptyMorning');
  }
  if (h < 18) {
    return translate('delight.emptyAfternoon');
  }
  return translate('delight.emptyEvening');
}

export function formatHabitCheckinToast(opts: {
  name: string;
  stepText?: string;
  nextStreak: number;
}): string {
  const { name, stepText, nextStreak } = opts;
  if (nextStreak === 3) return translate('delight.streak3', { name });
  if (nextStreak === 7) return translate('delight.streak7', { name });
  if (nextStreak === 14) return translate('delight.streak14', { name });
  if (nextStreak === 21) return translate('delight.streak21', { name });
  if (nextStreak === 30) return translate('delight.streak30', { name });
  if (nextStreak === 50 || nextStreak === 100 || nextStreak === 365) {
    return translate('delight.streakMilestone', { streak: nextStreak, name });
  }
  const step = stepText ? ` ${stepText}` : '';
  return nextStreak >= 2
    ? translate('delight.habitCheckedStreak', { name, step, streak: nextStreak })
    : translate('delight.habitChecked', { name, step });
}

/**
 * Computes consecutive checked days ending at `targetDate` (treating `targetDate` as checked)
 * from the habit's recent dot window without fabricating unseen history.
 */
export function estimateNextStreak(
  habit: Pick<Habit, 'recent_dots'>,
  targetDate: string,
): number {
  const checked = new Set(
    (habit.recent_dots ?? []).filter((d) => d.colors.length > 0).map((d) => d.date),
  );
  checked.add(targetDate);
  let count = 0;
  const cursor = new Date(`${targetDate}T12:00:00`);
  if (Number.isNaN(cursor.getTime())) return 1;
  while (checked.has(isoDate(cursor))) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return Math.max(1, count);
}

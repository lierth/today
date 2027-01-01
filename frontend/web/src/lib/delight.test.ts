import { describe, expect, it } from 'vitest';
import {
  estimateNextStreak,
  formatHabitCheckinToast,
  getDayClearMessage,
  getTodayEmptySubtitle,
  isStreakMilestone,
} from './delight';

describe('delight helpers', () => {
  it('returns time-aware day-clear messages and avoids praising pure cancellations', () => {
    expect(getDayClearMessage({ doneCount: 3, cancelCount: 0, hour: 9 })).toEqual({
      title: '上午就把今日清零了',
      detail: '完成 3 项',
    });
    expect(
      getDayClearMessage({ doneCount: 2, cancelCount: 1, hour: 15, hasOnlineDevice: true }),
    ).toEqual({
      title: '今日待办已全部完成',
      detail: '完成 2 项 · 桌面墨水屏已同步清零',
    });
    expect(getDayClearMessage({ doneCount: 5, cancelCount: 0, hour: 21 })).toEqual({
      title: '今日圆满收工',
      detail: '完成 5 项',
    });
    expect(
      getDayClearMessage({ doneCount: 0, cancelCount: 2, hour: 10, hasOnlineDevice: true }),
    ).toEqual({
      title: '今日待办已清空',
      detail: '已处理全部待办，剩余时间归你安排',
    });
  });

  it('returns appropriate empty subtitle by time of day', () => {
    expect(getTodayEmptySubtitle(8)).toContain('趁清晨');
    expect(getTodayEmptySubtitle(14)).toContain('今天还很宽裕');
    expect(getTodayEmptySubtitle(20)).toContain('今晚没有待办');
  });

  it('formats milestone and regular habit check-in toasts', () => {
    expect(isStreakMilestone(7)).toBe(true);
    expect(isStreakMilestone(4)).toBe(false);
    expect(formatHabitCheckinToast({ name: '喝水', nextStreak: 3 })).toBe(
      '连续 3 天达成「喝水」· 节奏起势',
    );
    expect(formatHabitCheckinToast({ name: '阅读', nextStreak: 7 })).toBe(
      '连续 7 天达成「阅读」· 稳住一整周',
    );
    expect(formatHabitCheckinToast({ name: '阅读', nextStreak: 14 })).toBe(
      '连续 14 天达成「阅读」· 两周如常',
    );
    expect(formatHabitCheckinToast({ name: '早起', nextStreak: 21 })).toBe(
      '连续 21 天达成「早起」· 已成日常习惯',
    );
    expect(formatHabitCheckinToast({ name: '冥想', nextStreak: 30 })).toBe(
      '连续 30 天达成「冥想」· 整月坚持',
    );
    expect(formatHabitCheckinToast({ name: '记账', nextStreak: 100 })).toBe(
      '连续 100 天达成「记账」· 长期主义里程碑',
    );
    expect(formatHabitCheckinToast({ name: '喝水', stepText: '+1杯', nextStreak: 1 })).toBe(
      '已打卡「喝水」 +1杯',
    );
    expect(formatHabitCheckinToast({ name: '喝水', stepText: '+1杯', nextStreak: 4 })).toBe(
      '已打卡「喝水」 +1杯 · 连续 4 天',
    );
  });

  it('estimates next consecutive streak from recent dots', () => {
    expect(
      estimateNextStreak(
        {
          recent_dots: [
            { date: '2026-12-30', colors: ['#3250d2'] },
            { date: '2026-12-29', colors: ['#3250d2'] },
            { date: '2026-12-27', colors: ['#3250d2'] },
          ],
        },
        '2026-12-31',
      ),
    ).toBe(3);
  });
});

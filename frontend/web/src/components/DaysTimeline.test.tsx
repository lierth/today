import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DayEvent } from '@today/shared';
import {
  buildTimelineEvents,
  DaysTimeline,
  layoutTimelineEvents,
  MIN_EVENT_GAP,
} from './DaysTimeline';

const hapticSpy = vi.fn();

vi.mock('@/lib/haptics', () => ({
  haptic: (kind?: string) => hapticSpy(kind),
}));

const almanacSpy = vi.fn(async (year: number, span?: '1y' | '3y') => ({
  year,
  from: span === '3y' ? `${year - 1}-01-01` : `${year - 1}-12-15`,
  to: span === '3y' ? `${year + 1}-12-31` : `${year}-12-31`,
  events: [
    {
      date: `${year - 1}-12-22`,
      title: '冬至',
      kind: 'solar_term' as const,
    },
    {
      date: `${year}-01-01`,
      title: '元旦节',
      kind: 'festival' as const,
      holiday_kind: 'off' as const,
    },
    {
      date: `${year}-01-04`,
      title: '春节调休',
      kind: 'festival' as const,
      holiday_kind: 'work' as const,
    },
    {
      date: `${year}-01-05`,
      title: '小寒',
      kind: 'solar_term' as const,
    },
    {
      date: `${year + 1}-02-04`,
      title: '立春',
      kind: 'solar_term' as const,
    },
  ],
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      almanac: (year: number, span?: '1y' | '3y') => almanacSpy(year, span),
    },
  };
});

const SAMPLE_PERSONAL: DayEvent[] = [
  {
    id: 'p1',
    title: '妈妈生日',
    kind: 'countup',
    target_date: '1970-01-05',
    repeat_rule: 'yearly',
    icon: 'heart',
    color: '',
    pinned: false,
    remind_days_before: 1,
    done: false,
    notes: '',
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    days_delta: 0,
  },
  {
    id: 'p2',
    title: '去冰岛看极光',
    kind: 'bucket',
    target_date: '',
    repeat_rule: 'none',
    icon: 'sparkles',
    color: '',
    pinned: false,
    remind_days_before: -1,
    done: false,
    notes: '',
    sort_order: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    days_delta: 0,
  },
];

describe('DaysTimeline layout engine', () => {
  it('merges almanac with yearly-projected personal events, excludes bucket items, and respects mine filter', () => {
    const all = buildTimelineEvents({
      year: 2027,
      from: '2026-12-15',
      to: '2027-12-31',
      todayKey: '2027-01-01',
      almanacEvents: [
        { date: '2026-12-22', title: '冬至', kind: 'solar_term' },
        { date: '2027-01-05', title: '小寒', kind: 'solar_term' },
      ],
      personalEvents: SAMPLE_PERSONAL,
      filter: 'all',
    });

    expect(all.map((e) => `${e.date}:${e.title}`)).toEqual([
      '2026-12-22:冬至',
      '2027-01-05:妈妈生日',
      '2027-01-05:小寒',
    ]);
    expect(all[0]?.deltaDays).toBe(-10);
    expect(all[1]?.deltaDays).toBe(4);

    const mine = buildTimelineEvents({
      year: 2027,
      from: '2026-12-15',
      to: '2027-12-31',
      todayKey: '2027-01-01',
      almanacEvents: [{ date: '2027-01-05', title: '小寒', kind: 'solar_term' }],
      personalEvents: SAMPLE_PERSONAL,
      filter: 'mine',
    });
    expect(mine).toHaveLength(1);
    expect(mine[0]?.title).toBe('妈妈生日');
  });

  it('projects yearly personal events across full 3-year span (prev, current, next year)', () => {
    const all = buildTimelineEvents({
      year: 2027,
      from: '2026-01-01',
      to: '2028-12-31',
      todayKey: '2027-01-01',
      almanacEvents: [{ date: '2027-01-05', title: '小寒', kind: 'solar_term' }],
      personalEvents: SAMPLE_PERSONAL,
      filter: 'all',
    });

    expect(all.map((e) => `${e.date}:${e.title}`)).toEqual([
      '2026-01-05:妈妈生日',
      '2027-01-05:妈妈生日',
      '2027-01-05:小寒',
      '2028-01-05:妈妈生日',
    ]);
  });

  it('relaxes adjacent close events by at least MIN_EVENT_GAP to prevent overlap', () => {
    const events = [
      {
        key: 'a',
        date: '2027-01-04',
        title: 'A',
        source: 'almanac' as const,
        kind: 'festival' as const,
        deltaDays: 3,
      },
      {
        key: 'b',
        date: '2027-01-05',
        title: 'B',
        source: 'personal' as const,
        kind: 'countup' as const,
        deltaDays: 4,
      },
      {
        key: 'c',
        date: '2027-01-05',
        title: 'C',
        source: 'almanac' as const,
        kind: 'solar_term' as const,
        deltaDays: 4,
      },
    ];

    const laidOut = layoutTimelineEvents(events, '2026-12-15', '2027-12-31', '2027-01-01');
    expect(laidOut.items[1]!.labelY - laidOut.items[0]!.labelY).toBeGreaterThanOrEqual(MIN_EVENT_GAP);
    expect(laidOut.items[2]!.labelY - laidOut.items[1]!.labelY).toBeGreaterThanOrEqual(MIN_EVENT_GAP);
    expect(laidOut.todayY).not.toBeNull();
  });
});

describe('DaysTimeline component', () => {
  it('renders 3-year span, yearly markers, and switches years without refetching almanac', async () => {
    almanacSpy.mockClear();
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const onEdit = vi.fn();
    const onCreate = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <DaysTimeline
          todayKey="2027-01-01"
          personalEvents={SAMPLE_PERSONAL}
          onEditEvent={onEdit}
          onCreateOnDate={onCreate}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('元旦节')).toBeTruthy();
    expect(document.documentElement.dataset['routeScrollManaged']).toBe('/days');
    delete document.documentElement.dataset['routeScrollManaged'];
    expect(almanacSpy).toHaveBeenCalledTimes(1);
    expect(almanacSpy).toHaveBeenCalledWith(2027, '3y');
    expect(screen.getByText('+10')).toBeTruthy();
    expect(screen.getByText('休')).toBeTruthy();
    expect(screen.getByText('班')).toBeTruthy();
    expect(screen.getByText('立春')).toBeTruthy();
    expect(screen.getAllByText('妈妈生日')).toHaveLength(3);
    expect(screen.getByText('2026')).toBeTruthy();
    expect(screen.getByText('2027')).toBeTruthy();
    expect(screen.getByText('2028')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /在 2027-01-05 新建事件/ }));
    expect(onCreate).toHaveBeenCalledWith('2027-01-05');

    fireEvent.click(screen.getAllByRole('button', { name: /编辑 妈妈生日/ })[1]!);
    expect(onEdit).toHaveBeenCalledWith(SAMPLE_PERSONAL[0]);

    // Open year selector and verify exact 3 options without refetching.
    fireEvent.click(screen.getByRole('combobox', { name: '选择年份' }));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['2026年', '2027年', '2028年']);
    fireEvent.click(options[2]!);
    expect(almanacSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('tab', { name: '仅我的' }));
    expect(screen.queryByText('小寒')).toBeNull();
    expect(screen.getAllByText('妈妈生日')).toHaveLength(3);

    scrollToSpy.mockRestore();
  });

  it('applies scroll focus motion and triggers debounced touchmove haptics without buzzing during programmatic scroll', async () => {
    hapticSpy.mockClear();

    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const rafQueue: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const flushRaf = () => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const cb of batch) cb(0);
    };

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    render(
      <QueryClientProvider client={client}>
        <DaysTimeline
          todayKey="2027-01-01"
          personalEvents={SAMPLE_PERSONAL}
          onEditEvent={() => {}}
          onCreateOnDate={() => {}}
        />
      </QueryClientProvider>,
    );

    const newYearBtn = await screen.findByRole('button', { name: /在 2027-01-01 新建事件/ });
    const lichunBtn = screen.getByRole('button', { name: /在 2028-02-04 新建事件/ });
    const timelineWrap = newYearBtn.parentElement as HTMLElement;

    // Simulate container positioned so focusY lands on 2027-01-01 (today + year start).
    const focusTarget = 0.36 * 800;
    const newYearY = parseFloat(newYearBtn.style.top);
    const lichunY = parseFloat(lichunBtn.style.top);
    let containerTop = focusTarget - newYearY;
    vi.spyOn(timelineWrap, 'getBoundingClientRect').mockImplementation(() => ({
      top: containerTop,
      bottom: containerTop + 10000,
      left: 0,
      right: 360,
      width: 360,
      height: 10000,
      x: 0,
      y: containerTop,
      toJSON: () => {},
    }));

    // Flush initial auto-scroll raf and wait past 120ms lock.
    flushRaf();
    vi.advanceTimersByTime(150);
    hapticSpy.mockClear();

    window.dispatchEvent(new Event('scroll'));
    flushRaf();
    expect(newYearBtn.dataset['focused']).toBe('true');
    expect(newYearBtn.style.transform).toContain('translate3d(');
    expect(newYearBtn.style.transform).toContain('scale3d(');

    // Move past cooldown and drag finger onto 2028-02-04 (crosses 2028 Jan 1 year boundary -> medium).
    vi.advanceTimersByTime(160);
    containerTop = focusTarget - lichunY;
    window.dispatchEvent(new Event('touchmove'));
    expect(hapticSpy).toHaveBeenCalledWith('medium');

    // Immediate next touchmove inside cooldown must not buzz again.
    hapticSpy.mockClear();
    containerTop = focusTarget - newYearY;
    window.dispatchEvent(new Event('touchmove'));
    expect(hapticSpy).not.toHaveBeenCalled();

    // Clicking Today triggers one light click haptic, then suppresses scroll haptics during 900ms lock.
    hapticSpy.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '今天' }));
    expect(hapticSpy).toHaveBeenCalledTimes(1);
    expect(hapticSpy).toHaveBeenCalledWith('light');
    hapticSpy.mockClear();
    vi.advanceTimersByTime(200);
    containerTop = focusTarget - lichunY;
    window.dispatchEvent(new Event('scroll'));
    flushRaf();
    expect(hapticSpy).not.toHaveBeenCalled();

    // Wait past 900ms programmatic lock and verify scrolling onto lichun focuses it.
    vi.advanceTimersByTime(800);
    window.dispatchEvent(new Event('scroll'));
    flushRaf();
    expect(lichunBtn.dataset['focused']).toBe('true');

    rafSpy.mockRestore();
    cancelRafSpy.mockRestore();
    scrollToSpy.mockRestore();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight });
    vi.useRealTimers();
  });
});

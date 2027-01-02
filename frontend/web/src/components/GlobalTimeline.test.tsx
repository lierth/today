import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TimelinePayload } from '@today/shared';
import { GlobalTimeline, layoutGlobalTimelineEvents, MIN_EVENT_GAP } from './GlobalTimeline';

const timelineSpy = vi.fn(async (from: string, to: string): Promise<TimelinePayload> => {
  const year = Number(from.slice(0, 4));
  return {
    today: '2027-01-02',
    from,
    to,
    earliest_year: 2025,
    almanac: [
      {
        date: `${year}-01-01`,
        title: `元旦${year}`,
        kind: 'festival',
        holiday_kind: 'off',
      },
    ],
    task_days:
      year === 2025
        ? [
            {
              date: '2025-05-01',
              open_count: 0,
              done_count: 2,
              top_title: '复盘年度目标',
              items: [{ id: 'old-1', title: '复盘年度目标', done: true }],
            },
          ]
        : year === 2027
          ? [
              {
                date: '2027-01-10',
                open_count: 1,
                done_count: 0,
                top_title: '团队周会同步排期',
                items: [{ id: 'task-1', title: '团队周会同步排期', done: false, due_time: '10:00' }],
              },
            ]
          : [],
  };
});

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      timeline: (from: string, to: string) => timelineSpy(from, to),
      days: async () => ({
        today: '2027-01-02',
        events: [
          {
            id: 'd-1',
            title: '入职纪念日',
            kind: 'countup' as const,
            target_date: '2025-03-10',
            repeat_rule: 'yearly' as const,
            icon: 'heart',
            color: '',
            pinned: false,
            remind_days_before: -1,
            done: false,
            notes: '',
            sort_order: 0,
            created_at: '2025-03-10T00:00:00Z',
            updated_at: '2025-03-10T00:00:00Z',
            days_delta: 663,
          },
        ],
      }),
      subscriptions: async () => ({
        today: '2027-01-02',
        subscriptions: [
          {
            id: 's-1',
            name: 'Claude Pro',
            amount_cents: 2000,
            currency: 'USD' as const,
            cycle: 'monthly' as const,
            next_date: '2027-01-05',
            effective_date: '2027-01-05',
            days_delta: 3,
            remind_days_before: 3,
            auto_renew: true,
            status: 'active' as const,
            category: 'ai' as const,
          },
        ],
        summary: {
          active_count: 1,
          due_soon_count: 1,
          monthly_cny_cents: 14500,
          yearly_cny_cents: 174000,
          due_30d_cny_cents: 14500,
          due_30d_count: 1,
          next_due: null,
        },
      }),
    },
  };
});

describe('GlobalTimeline', () => {
  beforeEach(() => {
    timelineSpy.mockClear();
    window.scrollTo = vi.fn();
  });

  it('filters across all, tasks, days, and subscriptions with zero native inputs', async () => {
    const onOpenTask = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <GlobalTimeline todayKey="2027-01-02" onOpenTask={onOpenTask} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('元旦2027')).toBeTruthy();
    expect(screen.getByText('10:00 团队周会同步排期')).toBeTruthy();
    expect(screen.getAllByText('入职纪念日').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Claude Pro 续费/).length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('select')).toBeNull();
    expect(container.querySelector('input[type="date"]')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: '事项' }));
    expect(screen.getByText('10:00 团队周会同步排期')).toBeTruthy();
    expect(screen.queryByText('元旦2027')).toBeNull();
    expect(screen.queryByText(/Claude Pro 续费/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '查看事项 团队周会同步排期' }));
    expect(onOpenTask).toHaveBeenCalledWith('task-1');

    fireEvent.click(screen.getByRole('tab', { name: '节点' }));
    expect(screen.getAllByText('入职纪念日').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('10:00 团队周会同步排期')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: '订阅' }));
    expect(screen.getAllByText(/Claude Pro 续费/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('元旦2027')).toBeNull();
  });

  it('loads earlier year on demand and compensates scrollY to avoid jumping', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <GlobalTimeline todayKey="2027-01-02" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('元旦2027')).toBeTruthy();
    expect(timelineSpy).not.toHaveBeenCalledWith('2025-01-01', '2025-12-31');

    const loadEarlierBtn = screen.getByRole('button', { name: /加载更早一年（2025 年）/ });
    const scrollSpy = vi.spyOn(window, 'scrollTo');
    scrollSpy.mockClear();

    let simulatedScrollY = 400;
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      get: () => simulatedScrollY,
    });
    scrollSpy.mockImplementation((opts?: ScrollToOptions | number) => {
      if (typeof opts === 'object' && opts && typeof opts.top === 'number') {
        simulatedScrollY = opts.top;
      }
    });

    fireEvent.click(loadEarlierBtn);

    await waitFor(() => {
      expect(timelineSpy).toHaveBeenCalledWith('2025-01-01', '2025-12-31');
    });
    expect(await screen.findByText('完成 2 项 · 复盘年度目标')).toBeTruthy();
    expect(scrollSpy).toHaveBeenCalled();
    const lastCall = scrollSpy.mock.calls.at(-1)?.[0] as { top: number; behavior: string } | undefined;
    expect(lastCall?.behavior).toBe('auto');
    expect(lastCall!.top).toBeGreaterThan(400 + 3650);
  });

  it('keeps the ruler mounted on empty filters with minimal icon and title only', async () => {
    const emptyClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    for (const year of [2026, 2027, 2028]) {
      const from = `${year}-01-01`;
      const to = `${year}-12-31`;
      emptyClient.setQueryData(['timeline', from, to], {
        today: '2027-01-02',
        from,
        to,
        earliest_year: 2025,
        almanac: [
          {
            date: `${year}-01-01`,
            title: `元旦${year}`,
            kind: 'festival',
            holiday_kind: 'off',
          },
        ],
        task_days: [],
      });
    }
    emptyClient.setQueryData(['days'], { today: '2027-01-02', events: [] });
    emptyClient.setQueryData(['subscriptions'], {
      today: '2027-01-02',
      subscriptions: [],
      summary: {
        active_count: 0,
        due_soon_count: 0,
        monthly_cny_cents: 0,
        yearly_cny_cents: 0,
        due_30d_cny_cents: 0,
        due_30d_count: 0,
        next_due: null,
      },
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      value: 3000,
    });

    render(
      <QueryClientProvider client={emptyClient}>
        <GlobalTimeline
          todayKey="2027-01-02"
          onOpenDays={vi.fn()}
          onOpenSubscriptions={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('元旦2027')).toBeTruthy();
    const rulerBefore = screen.getByTestId('global-timeline-ruler');
    const heightBefore = rulerBefore.style.height;
    timelineSpy.mockClear();

    const cases = [
      { tab: '事项', title: '暂无日程事项' },
      { tab: '节点', title: '暂无时间节点' },
      { tab: '订阅', title: '暂无订阅续费' },
    ];
    for (const c of cases) {
      fireEvent.click(screen.getByRole('tab', { name: c.tab }));
      const rulerEmpty = screen.getByTestId('global-timeline-ruler');
      expect(rulerEmpty).toBe(rulerBefore);
      expect(parseFloat(rulerEmpty.style.height)).toBeLessThanOrEqual(parseFloat(heightBefore));
      expect(screen.getByText(c.title)).toBeTruthy();
      expect(screen.queryByRole('button', { name: '查看全部' })).toBeNull();
      expect(screen.queryByRole('button', { name: '去添加纪念日' })).toBeNull();
      expect(screen.queryByRole('button', { name: '去管理订阅' })).toBeNull();
    }

    fireEvent.click(screen.getByRole('tab', { name: '全部' }));
    expect(await screen.findByText('元旦2027')).toBeTruthy();
    expect(timelineSpy).not.toHaveBeenCalledWith('2025-01-01', '2025-12-31');
  });

  it('centers initial scrollToToday at 50% viewport height and uplifts focus-area ticks', async () => {
    const prevInnerHeight = window.innerHeight;
    const prevScrollY = window.scrollY;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    const scrollSpy = vi.spyOn(window, 'scrollTo');
    scrollSpy.mockClear();

    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <GlobalTimeline todayKey="2027-01-02" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('元旦2027')).toBeTruthy();

      // Elastic layout places 2026-01-01 (almanac), 2026-03-10 (day), and 2027-01-01 (almanac) on expanded grid.
      // Verify scrollToToday centers at 50% viewport height and uplifts focus-area ticks.
      expect(scrollSpy).toHaveBeenCalled();
      const lastCall = scrollSpy.mock.calls.at(-1)?.[0] as { top: number; behavior: string } | undefined;
      expect(lastCall?.behavior).toBe('auto');
      expect(lastCall!.top).toBeGreaterThan(3284);

      const ruler = screen.getByTestId('global-timeline-ruler');
      const lines = Array.from(ruler.querySelectorAll('[data-wave-pool="1"] line')).filter(
        (ln) => ln.getAttribute('visibility') === 'visible',
      );
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.some((ln) => ln.getAttribute('stroke') === 'var(--accent)')).toBe(true);
    } finally {
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: prevInnerHeight,
      });
      Object.defineProperty(window, 'scrollY', { configurable: true, value: prevScrollY });
    }
  });

  it('renders 31-slot pure tick-line wave (zero circles), expands on scroll with beam breathing, and settles with zero idle rAF', async () => {
    const prevInnerHeight = window.innerHeight;
    const prevScrollY = window.scrollY;
    const prevRaf = window.requestAnimationFrame;
    const prevCancelRaf = window.cancelAnimationFrame;
    const prevGetRect = Element.prototype.getBoundingClientRect;
    const nowSpy = vi.spyOn(Date, 'now');

    let nowMs = 10_000;
    nowSpy.mockImplementation(() => nowMs);

    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    window.cancelAnimationFrame = vi.fn((id: number) => {
      rafQueue.delete(id);
    });

    const flushRaf = (dtMs: number) => {
      act(() => {
        nowMs += dtMs;
        const entries = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [, cb] of entries) {
          cb(nowMs);
        }
      });
    };

    let currentTop = 0;
    Element.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement;
      const isRulerContainer = el.getAttribute?.('data-testid') === 'global-timeline-ruler';
      const top = isRulerContainer ? currentTop : 0;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 800,
        bottom: top + 800,
        width: 800,
        height: 800,
        toJSON: () => ({}),
      };
    };

    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 3000 });

    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <GlobalTimeline todayKey="2027-01-02" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('元旦2027')).toBeTruthy();
      expect((await screen.findAllByText(/Claude Pro/)).length).toBeGreaterThan(0);

      const ruler = screen.getByTestId('global-timeline-ruler');
      // Zero concentric circle ripples remain in the DOM.
      expect(ruler.querySelector('[data-ripple-pool]')).toBeNull();

      const wavePool = ruler.querySelector('[data-wave-pool="1"]');
      expect(wavePool).toBeTruthy();
      const waveLines = Array.from(wavePool!.querySelectorAll('line'));
      expect(waveLines).toHaveLength(31);

      const beam = ruler.querySelector('[data-cursor-beam="1"]') as HTMLElement | null;
      expect(beam).toBeTruthy();

      const getVisibleStats = () => {
        const vis = waveLines.filter((ln) => ln.getAttribute('visibility') === 'visible');
        const maxX2 = vis.reduce((acc, ln) => Math.max(acc, Number(ln.getAttribute('x2'))), 0);
        return { count: vis.length, maxX2 };
      };

      const restStats = getVisibleStats();
      expect(restStats.count).toBeGreaterThan(0);
      expect(beam!.style.transform).toContain('scaleX(0.720)');
      expect(Number(beam!.style.opacity)).toBeCloseTo(0.65, 2);

      // Advance past initial scrollToToday('auto') instantJumpUntilRef window (150ms).
      nowMs += 200;

      // Simulate sustained everyday scrolling across multiple 16ms frames.
      for (let step = 1; step <= 6; step++) {
        currentTop = -step * 24;
        fireEvent.scroll(window);
        flushRaf(16);
      }

      const activeStats = getVisibleStats();
      expect(activeStats.count).toBeGreaterThan(restStats.count);
      expect(activeStats.maxX2).toBeGreaterThan(restStats.maxX2);
      expect(activeStats.maxX2).toBeLessThanOrEqual(78);

      const beamScaleMatch = /scaleX\(([\d.]+)\)/.exec(beam!.style.transform);
      expect(Number(beamScaleMatch?.[1] ?? 0)).toBeGreaterThan(0.72);
      expect(Number(beam!.style.opacity)).toBeGreaterThan(0.65);

      // Stop scrolling and drive exponential decay until energy settles and rAF stops.
      for (let i = 0; i < 60 && rafQueue.size > 0; i++) {
        flushRaf(32);
      }
      expect(rafQueue.size).toBe(0);
      expect(beam!.style.transform).toContain('scaleX(0.720)');
      expect(Number(beam!.style.opacity)).toBeCloseTo(0.65, 2);
      expect(getVisibleStats().count).toBeLessThan(activeStats.count);
    } finally {
      nowSpy.mockRestore();
      window.requestAnimationFrame = prevRaf;
      window.cancelAnimationFrame = prevCancelRaf;
      Element.prototype.getBoundingClientRect = prevGetRect;
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: prevInnerHeight,
      });
      Object.defineProperty(window, 'scrollY', { configurable: true, value: prevScrollY });
    }
  });

  it('keeps wave pool hidden and beam at rest when prefers-reduced-motion is reduce', async () => {
    const prevMatchMedia = window.matchMedia;
    const prevRaf = window.requestAnimationFrame;
    const rafQueue: FrameRequestCallback[] = [];
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });

    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <GlobalTimeline todayKey="2027-01-02" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('元旦2027')).toBeTruthy();
      fireEvent.scroll(window);
      act(() => {
        while (rafQueue.length > 0) {
          const cb = rafQueue.shift()!;
          cb(Date.now());
        }
      });

      const ruler = screen.getByTestId('global-timeline-ruler');
      expect(ruler.querySelector('[data-ripple-pool]')).toBeNull();
      const waveLines = Array.from(ruler.querySelectorAll('[data-wave-pool="1"] line'));
      expect(waveLines).toHaveLength(31);
      for (const ln of waveLines) {
        expect(ln.getAttribute('visibility')).toBe('hidden');
      }
      const beam = ruler.querySelector('[data-cursor-beam="1"]') as HTMLElement | null;
      expect(beam!.style.transform).toContain('scaleX(0.720)');
      expect(Number(beam!.style.opacity)).toBeCloseTo(0.65, 2);
      expect(rafQueue).toHaveLength(0);
    } finally {
      window.matchMedia = prevMatchMedia;
      window.requestAnimationFrame = prevRaf;
    }
  });

  it('does not inject wave energy during instant jump window', async () => {
    const prevInnerHeight = window.innerHeight;
    const prevScrollY = window.scrollY;
    const prevRaf = window.requestAnimationFrame;
    const prevCancelRaf = window.cancelAnimationFrame;
    const prevGetRect = Element.prototype.getBoundingClientRect;
    const nowSpy = vi.spyOn(Date, 'now');

    let nowMs = 20_000;
    nowSpy.mockImplementation(() => nowMs);

    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    window.cancelAnimationFrame = vi.fn((id: number) => {
      rafQueue.delete(id);
    });

    const flushRaf = (dtMs: number) => {
      act(() => {
        nowMs += dtMs;
        const entries = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [, cb] of entries) {
          cb(nowMs);
        }
      });
    };

    let currentTop = 0;
    Element.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement;
      const isRulerContainer = el.getAttribute?.('data-testid') === 'global-timeline-ruler';
      const top = isRulerContainer ? currentTop : 0;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 800,
        bottom: top + 800,
        width: 800,
        height: 800,
        toJSON: () => ({}),
      };
    };

    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 3000 });

    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <GlobalTimeline todayKey="2027-01-02" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('元旦2027')).toBeTruthy();
      expect((await screen.findAllByText(/Claude Pro/)).length).toBeGreaterThan(0);

      const ruler = screen.getByTestId('global-timeline-ruler');
      const beam = ruler.querySelector('[data-cursor-beam="1"]') as HTMLElement | null;

      // Large jump inside initial scrollToToday('auto') instantJumpUntilRef window injects zero energy.
      currentTop = -420;
      fireEvent.scroll(window);
      flushRaf(16);
      expect(beam!.style.transform).toContain('scaleX(0.720)');
      expect(Number(beam!.style.opacity)).toBeCloseTo(0.65, 2);
      expect(rafQueue.size).toBe(0);
    } finally {
      nowSpy.mockRestore();
      window.requestAnimationFrame = prevRaf;
      window.cancelAnimationFrame = prevCancelRaf;
      Element.prototype.getBoundingClientRect = prevGetRect;
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: prevInnerHeight,
      });
      Object.defineProperty(window, 'scrollY', { configurable: true, value: prevScrollY });
    }
  });

  it('enforces elastic 10px grid invariants, month ordering, and short-branch connectors on dense events', async () => {
    const mk = (id: string, date: string, title: string) => ({
      key: id,
      date,
      title,
      source: 'almanac' as const,
      kind: 'festival' as const,
      deltaDays: 0,
    });
    // 15 events in January 2027: same-day counts 1, 2, 3, 5 + adjacent days (2, 2).
    const denseEvents = [
      mk('d1-1', '2027-01-01', '元旦'),
      mk('d2-1', '2027-01-02', '事A'),
      mk('d2-2', '2027-01-02', '事B'),
      mk('d3-1', '2027-01-03', '事C'),
      mk('d3-2', '2027-01-03', '事D'),
      mk('d3-3', '2027-01-03', '事E'),
      mk('d4-1', '2027-01-04', '事F'),
      mk('d4-2', '2027-01-04', '事G'),
      mk('d4-3', '2027-01-04', '事H'),
      mk('d4-4', '2027-01-04', '事I'),
      mk('d4-5', '2027-01-04', '事J'),
      mk('d6-1', '2027-01-06', '事K'),
      mk('d6-2', '2027-01-06', '事L'),
      mk('d7-1', '2027-01-07', '事M'),
      mk('d7-2', '2027-01-07', '事N'),
    ];

    const laid = layoutGlobalTimelineEvents(denseEvents, '2027-01-01', '2027-02-05', '2027-01-02');
    expect(laid.items).toHaveLength(15);

    // 1) dayY strictly increasing and aligned to TOP_PAD (24) + 10 * n grid.
    for (let i = 0; i < laid.dayY.length; i++) {
      expect((laid.dayY[i]! - 24) % 10).toBe(0);
      if (i > 0) expect(laid.dayY[i]!).toBeGreaterThan(laid.dayY[i - 1]!);
    }

    // 2) Adjacent events spaced >= MIN_EVENT_GAP (60).
    for (let i = 1; i < laid.items.length; i++) {
      expect(laid.items[i]!.labelY - laid.items[i - 1]!.labelY).toBeGreaterThanOrEqual(
        MIN_EVENT_GAP,
      );
    }

    // 3) Every January event labelY strictly < Feb 1 dayY (index 31).
    const feb1Y = laid.dayY[31]!;
    for (const ev of laid.items) {
      expect(ev.labelY).toBeLessThan(feb1Y);
    }

    // 4) Rendered connectors use horizontal stubs + 1 shared stem per multi-event day (zero cubic Beziers).
    const origImpl = timelineSpy.getMockImplementation();
    timelineSpy.mockImplementation(async (from: string, to: string): Promise<TimelinePayload> => {
      const year = Number(from.slice(0, 4));
      return {
        today: '2027-01-02',
        from,
        to,
        earliest_year: 2025,
        almanac:
          year === 2027
            ? denseEvents.map((e) => ({ date: e.date, title: e.title, kind: 'festival' }))
            : [],
        task_days: [],
      };
    });

    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <GlobalTimeline todayKey="2027-01-02" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('事J')).toBeTruthy();
      const ruler = screen.getByTestId('global-timeline-ruler');
      const svg = ruler.querySelector('svg')!;

      // Zero legacy cubic Bezier 'C' curves anywhere in ruler connectors.
      const connectorPaths = Array.from(svg.querySelectorAll('[data-connector-key] path'));
      expect(connectorPaths.length).toBeGreaterThanOrEqual(15);
      for (const p of connectorPaths) {
        expect(p.getAttribute('d') ?? '').not.toContain(' C ');
      }

      // Single-event day (2027-01-01) has no shared stem; multi-event day (2027-01-04) has exactly 1.
      expect(svg.querySelector('[data-connector-stem="2027-01-01"]')).toBeNull();
      expect(svg.querySelectorAll('[data-connector-stem="2027-01-04"]')).toHaveLength(1);

      // Every visible wave line stays clamped within desktop maxWaveX2 (78).
      const waveLines = Array.from(svg.querySelectorAll('[data-wave-pool="1"] line')).filter(
        (ln) => ln.getAttribute('visibility') === 'visible',
      );
      for (const ln of waveLines) {
        expect(Number(ln.getAttribute('x2'))).toBeLessThanOrEqual(78);
      }
    } finally {
      if (origImpl) timelineSpy.mockImplementation(origImpl);
    }
  });

  it('uses compact 84px ruler on <=639px viewports and resets connectors to resting opacity off-focus', async () => {
    const prevMatchMedia = window.matchMedia;
    const prevInnerHeight = window.innerHeight;
    const prevScrollY = window.scrollY;
    const prevGetRect = Element.prototype.getBoundingClientRect;
    const prevRaf = window.requestAnimationFrame;

    const rafQueue: FrameRequestCallback[] = [];
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('max-width: 639px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    let currentTop = 0;
    Element.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement;
      const isRulerContainer = el.getAttribute?.('data-testid') === 'global-timeline-ruler';
      const top = isRulerContainer ? currentTop : 0;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 390,
        bottom: top + 800,
        width: 390,
        height: 800,
        toJSON: () => ({}),
      };
    };

    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 3000 });

    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <GlobalTimeline todayKey="2027-01-02" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('元旦2027')).toBeTruthy();
      const ruler = screen.getByTestId('global-timeline-ruler');
      const svg = ruler.querySelector('svg')!;
      expect(svg.getAttribute('width')).toBe('84');

      const waveLines = Array.from(svg.querySelectorAll('[data-wave-pool="1"] line')).filter(
        (ln) => ln.getAttribute('visibility') === 'visible',
      );
      expect(waveLines.length).toBeGreaterThan(0);
      for (const ln of waveLines) {
        expect(Number(ln.getAttribute('x2'))).toBeLessThanOrEqual(64);
      }

      const firstConn = svg.querySelector('[data-connector-key]') as SVGGElement | null;
      expect(firstConn).toBeTruthy();
      const restOp = firstConn!.dataset['restOp']!;

      // Scroll far away so the first connector leaves the ROW_EFFECT_RADIUS window and resets.
      currentTop = -2500;
      fireEvent.scroll(window);
      act(() => {
        while (rafQueue.length > 0) {
          const cb = rafQueue.shift()!;
          cb(Date.now());
        }
      });
      expect(Number(firstConn!.style.opacity)).toBeCloseTo(Number(restOp), 2);
    } finally {
      window.matchMedia = prevMatchMedia;
      window.requestAnimationFrame = prevRaf;
      Element.prototype.getBoundingClientRect = prevGetRect;
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: prevInnerHeight,
      });
      Object.defineProperty(window, 'scrollY', { configurable: true, value: prevScrollY });
    }
  });
});

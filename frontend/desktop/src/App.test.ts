import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import type { TodayView } from './mygo';
import App from './App.svelte';

const {
  today,
  inbox,
  matrix,
  moveQuadrant,
  quickAddInbox,
  setDone,
  openWebPath,
  openPage,
  quickCheckinHabit,
  stopHabitTimer,
  loadPrefs,
  toggleTheme,
  stopTheme,
  stopAccessibility,
} = vi.hoisted(() => ({
  today: vi.fn(),
  inbox: vi.fn().mockResolvedValue([]),
  matrix: vi.fn().mockResolvedValue({ q1: [], q2: [], q3: [], q4: [] }),
  moveQuadrant: vi.fn().mockResolvedValue(undefined),
  quickAddInbox: vi.fn().mockResolvedValue(undefined),
  setDone: vi.fn(),
  openWebPath: vi.fn().mockResolvedValue(undefined),
  openPage: vi.fn().mockResolvedValue(undefined),
  quickCheckinHabit: vi.fn().mockResolvedValue(undefined),
  stopHabitTimer: vi.fn().mockResolvedValue(undefined),
  loadPrefs: vi.fn(),
  toggleTheme: vi.fn().mockResolvedValue(undefined),
  stopTheme: vi.fn(),
  stopAccessibility: vi.fn(),
}));

vi.mock('mygo-runtime', () => ({ isMyGo: () => true }));
vi.mock('./mygo', () => ({
  Panel: {
    today,
    inbox,
    matrix,
    moveQuadrant,
    quickAddInbox,
    setDone,
    openWebPath,
    openPage,
    quickCheckinHabit,
    stopHabitTimer,
    tags: async () => [],
  },
}));
vi.mock('./lib/theme', () => ({
  colorBlind: {
    subscribe: (run: (value: boolean) => void) => {
      run(false);
      return () => {};
    },
  },
  isDark: {
    subscribe: (run: (value: boolean) => void) => {
      run(false);
      return () => {};
    },
  },
  uiStyle: {
    subscribe: (run: (value: string) => void) => {
      run('slate');
      return () => {};
    },
  },
  toggleTheme,
  loadPrefs,
  startTheme: () => stopTheme,
  watchAccessibility: () => stopAccessibility,
}));

const initial: TodayView = {
  date: '11月24日',
  weekday: '周二',
  lunar: '农历十月十六',
  total: 0,
  done: 0,
  items: [],
  carried: [],
  devices: [],
  weather: '',
  active_timers: [],
  habits: [],
  days: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  today.mockResolvedValue(structuredClone(initial));
  loadPrefs.mockResolvedValue(null);
});

describe('retained tray panel', () => {
  it('keeps a failed edit visible after reloading the original row', async () => {
    today.mockResolvedValue({
      ...initial,
      total: 1,
      items: [{ id: 'a', title: '散步', done: false, time: '', pinned: false, carried: false }],
    });
    setDone.mockRejectedValueOnce(new Error('未能保存'));
    const user = userEvent.setup();
    render(App);
    await user.click(await screen.findByRole('checkbox', { name: '标为完成：散步' }));
    await waitFor(() => expect(today).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('alert').textContent).toBe('未能保存');
    expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  });

  it('resets automatic focus cues on reopen while keeping buttons keyboard-accessible', async () => {
    const user = userEvent.setup();
    render(App);
    await screen.findByRole('heading', { name: '11月24日 周二' });
    const panel = screen.getByRole('main');
    const openWeb = screen.getByRole('button', { name: '打开完整网页' });
    openWeb.focus();
    await user.tab();
    const settings = screen.getByRole('button', { name: '设置' });
    expect(document.activeElement).toBe(settings);
    expect(panel.classList.contains('keyboard')).toBe(true);

    await fireEvent(window, new Event('blur'));
    await fireEvent(window, new Event('focus'));
    expect(panel.classList.contains('keyboard')).toBe(false);
    expect(document.activeElement).toBe(settings);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '今天' }));
    expect(panel.classList.contains('keyboard')).toBe(true);
    await user.tab();
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('快速添加'));
    await fireEvent.pointerDown(window);
    expect(panel.classList.contains('keyboard')).toBe(false);
  });

  it('refreshes on reopen without clearing content or the input draft', async () => {
    const user = userEvent.setup();
    render(App);
    await screen.findByRole('heading', { name: '11月24日 周二' });
    const field = screen.getByLabelText('快速添加') as HTMLInputElement;
    await user.type(field, '明天整理文档');

    let finish!: (view: TodayView) => void;
    today.mockImplementationOnce(
      () =>
        new Promise<TodayView>((resolve) => {
          finish = resolve;
        }),
    );
    await fireEvent(window, new Event('focus'));
    await waitFor(() => expect(today).toHaveBeenCalledTimes(2));
    expect(loadPrefs).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('heading', { name: '11月24日 周二' })).toBeTruthy();
    expect(field.value).toBe('明天整理文档');

    finish({ ...initial, date: '11月25日', weekday: '周三' });
    await screen.findByRole('heading', { name: '11月25日 周三' });
    expect(screen.getByLabelText('快速添加')).toBe(field);
    expect(field.value).toBe('明天整理文档');
  });

  it('does not start a duplicate initial read and releases subscriptions', async () => {
    today.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = render(App);
    await waitFor(() => expect(today).toHaveBeenCalledTimes(1));
    await fireEvent(window, new Event('focus'));
    expect(today).toHaveBeenCalledTimes(1);
    unmount();
    expect(stopTheme).toHaveBeenCalledOnce();
    expect(stopAccessibility).toHaveBeenCalledOnce();
  });

  it('refreshes device state while the tray panel stays open', async () => {
    vi.useFakeTimers();
    const next = {
      ...initial,
      devices: [
        { id: 'screen', name: '屏幕', online: true, battery: '', climate: '', since: '在线' },
      ],
    };
    const view = render(App);
    try {
      await act(async () => {
        await Promise.resolve();
      });
      today.mockResolvedValueOnce(next);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByLabelText('在线')).toBeTruthy();
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('hides dangling 天气· text and renders an unboxed empty state and amber offline chip', async () => {
    today.mockResolvedValueOnce({
      ...initial,
      weather: '天气·',
      devices: [
        {
          id: 'screen',
          name: '墨水屏',
          online: false,
          battery: '80%',
          climate: '',
          since: '10分钟前',
        },
      ],
    });
    const { container } = render(App);
    await screen.findByText('今天还没有事项');
    expect(container.textContent).not.toContain('天气·');
    expect(screen.getByText('离线')).toBeTruthy();
    expect(container.querySelector('.empty-state')?.closest('.card')).toBeNull();
    const dot = screen.getByLabelText('离线');
    expect(dot.classList.contains('warn')).toBe(true);
    expect(dot.classList.contains('bad')).toBe(false);
  });

  it('toggles light/dark mode via single toolbar button and displays mono ratio progress', async () => {
    today.mockResolvedValueOnce({ ...initial, done: 2, total: 5 });
    const user = userEvent.setup();
    render(App);
    await screen.findByText('2/5');
    const toggleBtn = screen.getByRole('button', { name: '切换到深色' });
    await user.click(toggleBtn);
    expect(toggleTheme).toHaveBeenCalledOnce();
  });

  it('opens the full web workspace from the tray topbar button', async () => {
    today.mockResolvedValueOnce(initial);
    const user = userEvent.setup();
    render(App);
    await screen.findByText('今天还没有事项');
    await user.click(screen.getByRole('button', { name: '打开完整网页' }));
    expect(openWebPath).toHaveBeenCalledWith('/');
  });

  it('shows active positive timers and stops them via stopHabitTimer', async () => {
    today.mockResolvedValue({
      ...initial,
      active_timers: [
        {
          habit_id: 'h-read',
          subproject_id: 's-read',
          habit_name: '阅读',
          subproject_name: '深度阅读',
          started_at: new Date(Date.now() - 125_000).toISOString(),
        },
      ],
    });
    const user = userEvent.setup();
    render(App);
    expect(await screen.findByText('阅读 · 深度阅读')).toBeTruthy();
    expect(screen.getByText(/02:0[5-9]/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '结束并打卡：阅读' }));
    expect(stopHabitTimer).toHaveBeenCalledWith('h-read', 's-read');
  });

  it('renders habit chips, countdown days, and reminder bell, and quick-checks simple habits', async () => {
    today.mockResolvedValue({
      ...initial,
      total: 1,
      items: [
        {
          id: 't1',
          title: '交周报',
          done: false,
          pinned: false,
          carried: false,
          time: '18:00',
          reminder: '17:30',
          priority: 2,
          important: true,
          urgent: false,
          inbox: false,
          subtask_done: 0,
          subtask_total: 0,
        },
      ],
      habits: [
        {
          id: 'h-water',
          name: '喝水',
          done_today: false,
          simple: true,
          sub_id: 's-cup',
          step: 1,
          unit: '杯',
          today_value: 0,
          has_timer: false,
        },
      ],
      days: [
        {
          id: 'd1',
          title: '交房租',
          kind: 'countdown',
          days_delta: 3,
          label: '还有 3 天',
        },
      ],
    });
    const user = userEvent.setup();
    render(App);
    expect(await screen.findByLabelText('提醒时间 17:30')).toBeTruthy();
    expect(screen.getByText('交房租')).toBeTruthy();
    expect(screen.getByText('还有 3 天')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '喝水' }));
    expect(quickCheckinHabit).toHaveBeenCalledWith('h-water', 's-cup', 1);
  });

  it('defaults matrix tab to Q1 and switches focused quadrant card via 2x2 switcher', async () => {
    const mk = (id: string, title: string, important: boolean, urgent: boolean) => ({
      id,
      title,
      done: false,
      pinned: false,
      carried: false,
      time: '',
      reminder: '',
      priority: 0,
      important,
      urgent,
      inbox: true,
      subtask_done: 0,
      subtask_total: 0,
    });
    matrix.mockResolvedValueOnce({
      q1: [mk('m1', '紧急发布', true, true)],
      q2: [mk('m2', '年度规划', true, false)],
      q3: [mk('m3', '回复杂事', false, true)],
      q4: [],
    });
    const user = userEvent.setup();
    render(App);
    await screen.findByText('今天还没有事项');

    await user.click(screen.getByRole('tab', { name: '四象限' }));
    expect(await screen.findByText('紧急发布')).toBeTruthy();
    expect(screen.queryByText('年度规划')).toBeNull();
    expect(screen.queryByText('回复杂事')).toBeNull();

    const q1Btn = screen.getByRole('button', { name: /^重要且紧急/ });
    const q2Btn = screen.getByRole('button', { name: /^重要不紧急/ });
    const q3Btn = screen.getByRole('button', { name: /^紧急不重要/ });
    const q4Btn = screen.getByRole('button', { name: /^不重要不紧急/ });
    expect(q1Btn.getAttribute('aria-pressed')).toBe('true');
    expect(q2Btn.getAttribute('aria-pressed')).toBe('false');

    await user.click(q2Btn);
    expect(q2Btn.getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByText('年度规划')).toBeTruthy();
    expect(screen.queryByText('紧急发布')).toBeNull();

    await user.click(q3Btn);
    expect(await screen.findByText('回复杂事')).toBeTruthy();
    expect(screen.queryByText('年度规划')).toBeNull();

    await user.click(q4Btn);
    expect(await screen.findByText('暂无事项')).toBeTruthy();
  });
});

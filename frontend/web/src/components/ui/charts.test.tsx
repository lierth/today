import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  AnimatedNumber,
  DonutChart,
  RateBarChart,
  TrendLineChart,
  WeekProgressRings,
} from './charts';

describe('pure SVG chart primitives', () => {
  it('renders TrendLineChart with data and empty state', () => {
    const { rerender } = render(
      <TrendLineChart
        data={[
          { label: '12/29', value: 3 },
          { label: '12/30', value: 5 },
          { label: '12/31', value: 4 },
        ]}
      />,
    );
    expect(screen.getByRole('img', { name: '完成趋势折线图' })).toBeTruthy();
    expect(screen.getByText('12/29')).toBeTruthy();

    rerender(<TrendLineChart data={[]} emptyText="暂无趋势" />);
    expect(screen.getByText('暂无趋势')).toBeTruthy();
  });

  it('renders RateBarChart with data and empty state', () => {
    const { rerender } = render(
      <RateBarChart
        data={[
          { label: '周一', rate: 80 },
          { label: '周二', rate: 100 },
        ]}
      />,
    );
    expect(screen.getByRole('img', { name: '完成率趋势柱状图' })).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();

    rerender(<RateBarChart data={[]} emptyText="暂无比率" />);
    expect(screen.getByText('暂无比率')).toBeTruthy();
  });

  it('prevents last two X-axis labels from colliding on 14-day series', () => {
    const lineData = Array.from({ length: 14 }, (_, i) => ({
      label: `12/${18 + i}`,
      value: i % 5,
    }));
    const barData = lineData.map((d) => ({ label: d.label, rate: d.value * 20 }));

    const { unmount } = render(<TrendLineChart data={lineData} />);
    expect(screen.getByText('12/18')).toBeTruthy();
    expect(screen.getByText('12/31')).toBeTruthy();
    expect(screen.queryByText('12/30')).toBeNull();
    unmount();

    render(<RateBarChart data={barData} />);
    expect(screen.getByText('12/18')).toBeTruthy();
    expect(screen.getByText('12/31')).toBeTruthy();
    expect(screen.queryByText('12/30')).toBeNull();
  });

  it('renders DonutChart with slices and empty placeholder', () => {
    const { rerender } = render(
      <DonutChart
        centerValue={10}
        centerLabel="总计"
        slices={[
          { id: 'on_time', label: '按时完成', value: 7, color: 'var(--accent)' },
          { id: 'open', label: '未完成', value: 3, color: 'var(--line-strong)' },
        ]}
      />,
    );
    expect(screen.getByRole('img', { name: '分布环形图' })).toBeTruthy();
    expect(screen.getByText('按时完成')).toBeTruthy();
    expect(screen.getByText('70%')).toBeTruthy();

    rerender(<DonutChart slices={[]} centerLabel="总计" emptyText="无记录" />);
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getAllByText('无记录').length).toBeGreaterThan(0);
  });

  it('renders WeekProgressRings and emits selection callbacks', () => {
    const onSelect = vi.fn();
    render(
      <WeekProgressRings
        selectedDate="2026-12-30"
        onSelect={onSelect}
        days={[
          { date: '2026-12-29', weekday: '二', done: 2, total: 2 },
          { date: '2026-12-30', weekday: '三', done: 1, total: 2 },
        ]}
      />,
    );

    const wed = screen.getByRole('button', { name: '2026-12-30 打卡 1/2' });
    expect(wed.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '2026-12-29 打卡 2/2' }));
    expect(onSelect).toHaveBeenCalledWith('2026-12-29');
  });

  it('renders AnimatedNumber immediately when durationMs is 0', () => {
    const { rerender } = render(<AnimatedNumber value={12} suffix="%" durationMs={0} />);
    expect(screen.getByText('12%')).toBeTruthy();

    rerender(<AnimatedNumber value={85} suffix="%" durationMs={0} />);
    expect(screen.getByText('85%')).toBeTruthy();
  });
});

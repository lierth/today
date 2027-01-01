import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NextHolidayStrip } from './NextHolidayStrip';

describe('NextHolidayStrip', () => {
  it('renders nothing when holiday is null or undefined', () => {
    const { container } = render(<NextHolidayStrip holiday={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders active break message with emerald indicator', () => {
    render(
      <NextHolidayStrip
        holiday={{
          name: '春节',
          start_date: '2027-02-05',
          end_date: '2027-02-13',
          days_count: 9,
          days_until: 0,
          active: true,
        }}
      />,
    );
    expect(screen.getByText('春节假期进行中 · 共 9 天（2/5 – 2/13）')).toBeTruthy();
  });

  it('renders upcoming countdown and short date range', () => {
    render(
      <NextHolidayStrip
        holiday={{
          name: '春节',
          start_date: '2027-02-05',
          end_date: '2027-02-13',
          days_count: 9,
          days_until: 35,
          active: false,
        }}
      />,
    );
    expect(screen.getByText('距春节假期（休 9 天）还有 35 天')).toBeTruthy();
    expect(screen.getByText('2/5 – 2/13')).toBeTruthy();
  });
});

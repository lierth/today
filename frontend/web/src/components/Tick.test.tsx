import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Tick } from './Tick';

describe('Tick priority border colors', () => {
  it('colors unchecked borders directly from task priority', () => {
    const onToggle = vi.fn();
    render(
      <div>
        <Tick item={{ id: 'p3', title: '高优', status: 'open', priority: 3 }} onToggle={onToggle} />
        <Tick item={{ id: 'p2', title: '中优', status: 'open', priority: 2 }} onToggle={onToggle} />
        <Tick item={{ id: 'p1', title: '低优', status: 'open', priority: 1 }} onToggle={onToggle} />
        <Tick item={{ id: 'p0', title: '无优', status: 'open', priority: 0 }} onToggle={onToggle} />
      </div>,
    );

    expect(screen.getByRole('checkbox', { name: '标为完成：高优' }).style.borderColor).toBe(
      'var(--q1)',
    );
    expect(screen.getByRole('checkbox', { name: '标为完成：中优' }).style.borderColor).toBe(
      'var(--q2)',
    );
    expect(screen.getByRole('checkbox', { name: '标为完成：低优' }).style.borderColor).toBe(
      'var(--q3)',
    );
    expect(screen.getByRole('checkbox', { name: '标为完成：无优' }).style.borderColor).toBe(
      'var(--line-strong)',
    );
  });
});

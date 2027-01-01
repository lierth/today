import { describe, expect, it } from 'vitest';
import {
  PRIORITY_BORDER_VAR,
  PRIORITY_COLOR_VAR,
  PRIORITY_OPTIONS,
  PRIORITY_OPTIONS_DESC,
} from './priority';

describe('priority tokens', () => {
  it('exports ascending/descending options with semantic colors and soft tints', () => {
    expect(PRIORITY_OPTIONS.map((p) => p.value)).toEqual([0, 1, 2, 3]);
    expect(PRIORITY_OPTIONS_DESC.map((p) => p.value)).toEqual([3, 2, 1, 0]);
    expect(PRIORITY_OPTIONS_DESC[0]).toMatchObject({
      label: '高',
      longLabel: '高优先级',
      colorVar: 'var(--q1)',
      softVar: 'var(--q1-soft)',
    });
  });

  it('maps color and unchecked border vars consistently', () => {
    expect(PRIORITY_COLOR_VAR).toEqual({
      3: 'var(--q1)',
      2: 'var(--q2)',
      1: 'var(--q3)',
      0: 'var(--q4)',
    });
    expect(PRIORITY_BORDER_VAR).toEqual({
      3: 'var(--q1)',
      2: 'var(--q2)',
      1: 'var(--q3)',
      0: 'var(--line-strong)',
    });
  });
});

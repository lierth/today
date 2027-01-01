import { useRef } from 'react';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEdgeBackSwipe } from './useEdgeBackSwipe';

const hapticSpy = vi.fn();

vi.mock('./haptics', () => ({
  haptic: (kind?: string) => hapticSpy(kind),
}));

function makeTouch(type: string, clientX: number, clientY: number) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(ev, 'touches', {
    configurable: true,
    value: [{ clientX, clientY }],
  });
  return ev;
}

function Harness({ enabled, onBack }: { enabled: boolean; onBack: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEdgeBackSwipe(ref, enabled, onBack);
  return <div ref={ref} data-testid="stage">subpage</div>;
}

describe('useEdgeBackSwipe', () => {
  afterEach(() => {
    hapticSpy.mockClear();
    document.body.innerHTML = '';
  });

  it('triggers onBack and haptic when swiping right from left edge <= 32px past 72px', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Harness enabled onBack={onBack} />);
    const stage = getByTestId('stage');

    document.body.dispatchEvent(makeTouch('touchstart', 18, 200));
    document.body.dispatchEvent(makeTouch('touchmove', 110, 204));
    expect(hapticSpy).toHaveBeenCalledWith('light');
    expect(stage.style.transform).toContain('translate3d(92.0px, 0, 0)');

    document.body.dispatchEvent(makeTouch('touchend', 110, 204));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(stage.style.transform).toBe('');
  });

  it('ignores touches starting outside 32px edge and aborts cleanly on touchcancel', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Harness enabled onBack={onBack} />);
    const stage = getByTestId('stage');

    document.body.dispatchEvent(makeTouch('touchstart', 48, 200));
    document.body.dispatchEvent(makeTouch('touchmove', 160, 200));
    document.body.dispatchEvent(makeTouch('touchend', 160, 200));
    expect(onBack).not.toHaveBeenCalled();

    document.body.dispatchEvent(makeTouch('touchstart', 12, 200));
    document.body.dispatchEvent(makeTouch('touchmove', 100, 200));
    document.body.dispatchEvent(makeTouch('touchcancel', 100, 200));
    expect(onBack).not.toHaveBeenCalled();
    expect(stage.style.transform).toBe('');
  });

  it('yields when a modal dialog is open', () => {
    const onBack = vi.fn();
    render(<Harness enabled onBack={onBack} />);
    const dialog = document.createElement('div');
    dialog.setAttribute('data-slot', 'dialog-content');
    document.body.appendChild(dialog);

    document.body.dispatchEvent(makeTouch('touchstart', 10, 200));
    document.body.dispatchEvent(makeTouch('touchmove', 120, 200));
    document.body.dispatchEvent(makeTouch('touchend', 120, 200));
    expect(onBack).not.toHaveBeenCalled();
    dialog.remove();
  });
});

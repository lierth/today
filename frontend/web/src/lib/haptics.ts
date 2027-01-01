export type HapticKind = 'light' | 'medium' | 'success';

const VIBRATE_PATTERN: Record<HapticKind, number | number[]> = {
  light: 8,
  medium: 14,
  success: [10, 28, 12],
};

const HAPTIC_INPUT_ID = 'today-haptic-switch';

let iosLabelEl: HTMLLabelElement | null = null;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isIosTouchBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function ensureIosSwitchLabel(): HTMLLabelElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (iosLabelEl && document.body.contains(iosLabelEl)) return iosLabelEl;

  let input = document.getElementById(HAPTIC_INPUT_ID) as HTMLInputElement | null;
  if (!input) {
    input = document.createElement('input');
    input.id = HAPTIC_INPUT_ID;
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.setAttribute('data-haptic', '1');
    input.setAttribute('aria-hidden', 'true');
    input.tabIndex = -1;
    input.style.cssText =
      'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(input);
  }

  let label = document.querySelector<HTMLLabelElement>(
    `label[for="${HAPTIC_INPUT_ID}"][data-haptic="1"]`,
  );
  if (!label) {
    label = document.createElement('label');
    label.htmlFor = HAPTIC_INPUT_ID;
    label.setAttribute('data-haptic', '1');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText =
      'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(label);
  }

  iosLabelEl = label;
  return label;
}

/**
 * Triggers a light native tactile feedback without adding layout shifts or errors.
 * Uses Vibration API when available, otherwise reuses a hidden iOS 17.4+ switch control
 * synchronously inside the caller's gesture stack.
 */
export function haptic(kind: HapticKind = 'light'): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (prefersReducedMotion()) return;

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(VIBRATE_PATTERN[kind]);
    } catch {
      // Ignore blocked or unsupported vibrate calls.
    }
    return;
  }

  if (!isIosTouchBrowser()) return;
  try {
    ensureIosSwitchLabel()?.click();
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.id === HAPTIC_INPUT_ID) {
      active.blur();
    }
  } catch {
    // Ignore restricted synthetic click errors.
  }
}

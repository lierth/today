import { cn } from '@/lib/utils';

/**
 * A 34×20 switch matching the Mac settings window: spring-eased track & knob
 * with gentle press stretch, passing the MouseEvent to onChange so callers
 * can anchor animations (such as theme ripple) at the exact click position.
 */
export function Toggle({
  label,
  hideLabel,
  hint,
  checked,
  onChange,
  disabled,
  icon,
  className,
}: {
  label: string;
  hideLabel?: boolean;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean, event: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-3',
        hideLabel ? 'min-h-0 py-0' : 'min-h-11 py-1.5 md:min-h-10',
        className,
      )}
    >
      {icon ? <span className="text-[var(--muted)]">{icon}</span> : null}
      {!hideLabel && (
        <div className="min-w-0 flex-1">
          <p className="text-[14px] text-[var(--fg)] md:text-[12.5px]">{label}</p>
          {hint ? (
            <p className="mt-0.5 text-[12px] text-[var(--muted)] md:text-[11px]">{hint}</p>
          ) : null}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={(e) => onChange(!checked, e)}
        className={cn(
          'group/toggle relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-[260ms] ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--accent)_24%,transparent)] md:h-5 md:w-[34px]',
          checked ? 'bg-[var(--fg)]' : 'bg-[var(--faint)]',
          disabled && 'opacity-50',
        )}
      >
        <span
          className={cn(
            'absolute top-[2px] left-[2px] h-[22px] w-[22px] rounded-full shadow-(--shadow-knob) transition-[transform,width,background-color] duration-[260ms] ease-[var(--ease-out)] group-active/toggle:w-[26px] md:h-4 md:w-4 md:group-active/toggle:w-[19px]',
            checked
              ? 'bg-[var(--toggle-knob-on)] translate-x-[18px] group-active/toggle:translate-x-[14px] md:translate-x-[14px] md:group-active/toggle:translate-x-[11px]'
              : 'bg-[var(--toggle-knob)] translate-x-0',
          )}
        />
      </button>
    </div>
  );
}

import { useId } from 'react';
import { cn } from '@/lib/utils';

export function HorizonDayStamp({
  animate = false,
  className,
}: {
  animate?: boolean;
  className?: string;
}) {
  const clipId = useId();
  return (
    <svg
      viewBox="0 0 44 44"
      fill="currentColor"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="44" height="20.75" />
        </clipPath>
      </defs>
      <circle
        cx="22"
        cy="20.75"
        r="13.5"
        clipPath={`url(#${clipId})`}
        className={animate ? 'horizon-sun-rise' : undefined}
      />
      <rect x="5" y="24.25" width="34" height="5" rx="2.5" />
      <rect x="11.25" y="32.25" width="21.5" height="4.5" rx="2.25" />
    </svg>
  );
}

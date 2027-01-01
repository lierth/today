import { useI18n } from '@/lib/i18n';

export function ProgressRing({ done, total }: { done: number; total: number }) {
  const { t } = useI18n();
  const size = 22;
  const stroke = 2.5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const share = total > 0 ? Math.min(1, done / total) : 0;

  return (
    <div
      className="flex shrink-0 items-center gap-2 text-[12px] font-medium text-ctl-fg"
      role="img"
      aria-label={t('progressRing.aria', { done, total })}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--line)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - share)}
          style={{ transition: 'stroke-dashoffset .3s var(--ease)' }}
        />
      </svg>
      <span>
        {done} / {total}
      </span>
    </div>
  );
}

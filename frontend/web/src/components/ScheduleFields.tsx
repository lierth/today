import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { api } from '@/lib/api';
import { keys } from '@/lib/queries';
import { useI18n, type MessageKey } from '@/lib/i18n';
import { isoDate, tomorrow } from '@/lib/schedule';
import { Button } from './ui/button';
import { Collapsible } from './ui/collapsible';
import { DatePickerPanel } from './ui/date-picker';
import { InlineAlert } from './ui/inline-alert';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { TimePicker } from './TimePicker';
import { cn } from '@/lib/utils';

const presets: ReadonlyArray<readonly [string, MessageKey]> = [
  ['none', 'schedule.repeatNone'],
  ['FREQ=DAILY', 'schedule.repeatDaily'],
  ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'schedule.repeatWeekdays'],
  ['FREQ=WEEKLY', 'schedule.repeatWeekly'],
  ['FREQ=MONTHLY', 'schedule.repeatMonthly'],
];
const WEEKDAY_KEYS: readonly MessageKey[] = [
  'calendar.weekday.0',
  'calendar.weekday.1',
  'calendar.weekday.2',
  'calendar.weekday.3',
  'calendar.weekday.4',
  'calendar.weekday.5',
  'calendar.weekday.6',
];
const days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const weekly = 'FREQ=WEEKLY;BYDAY=';

type IntervalFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY';

function parseSimpleInterval(rule: string): { freq: IntervalFreq; interval: number } | null {
  const m = rule
    .trim()
    .toUpperCase()
    .match(/^FREQ=(DAILY|WEEKLY|MONTHLY);INTERVAL=(\d+)$/);
  if (!m?.[1] || !m[2]) return null;
  const interval = Number(m[2]);
  if (!Number.isInteger(interval) || interval < 1) return null;
  return { freq: m[1] as IntervalFreq, interval };
}

function isValidRRule(rule: string): boolean {
  const trimmed = rule.trim().toUpperCase();
  if (!trimmed) return true;
  return /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;|$)/.test(trimmed);
}

export function ScheduleFields({
  date,
  time,
  repeat,
  onDate,
  onTime,
  onRepeat,
}: {
  date: string;
  time: string;
  repeat: string;
  onDate: (value: string) => void;
  onTime: (value: string) => void;
  onRepeat: (value: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<'right' | 'bottom'>('bottom');
  const [choice, setChoice] = useState<string>();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const today = useQuery({ queryKey: keys.day, queryFn: api.day });
  const key = today.data?.key ?? isoDate(new Date());
  const selected = new Date((date || key) + 'T12:00:00');
  const preset = presets.find(([rule]) => rule === (repeat || 'none'));
  const weekdays = repeat.startsWith(weekly) ? repeat.slice(weekly.length).split(',') : [];
  const byDay = weekdays.length > 0 && weekdays.every((d) => days.includes(d));
  const simpleInterval = parseSimpleInterval(repeat);
  const mode = choice ?? preset?.[0] ?? (byDay ? 'weekdays' : 'interval');
  const rruleInvalid = Boolean(repeat.trim()) && !isValidRRule(repeat);
  const showAdvanced =
    advancedOpen || Boolean(repeat.trim() && !preset && !byDay && !simpleInterval);

  // Show the same first weekday the store will schedule, including weekends.
  if (byDay) {
    const start = (selected.getDay() + 6) % 7;
    const offset = Math.min(...weekdays.map((day) => (days.indexOf(day) - start + 7) % 7));
    selected.setDate(selected.getDate() + offset);
  }
  const first = isoDate(selected);
  const dateLabel = first === key ? t('common.today') : first === tomorrow(key) ? t('common.tomorrow') : first;
  const intervalValue = simpleInterval?.interval ?? 2;
  const intervalFreq: IntervalFreq = simpleInterval?.freq ?? 'WEEKLY';

  function chooseDate(next: string) {
    onDate(next);
    setOpen(false);
  }

  function chooseRule(rule: string) {
    setChoice(rule === 'interval' || rule === 'weekdays' ? rule : undefined);
    if (rule === 'interval') {
      const next = simpleInterval
        ? `FREQ=${simpleInterval.freq};INTERVAL=${simpleInterval.interval}`
        : 'FREQ=WEEKLY;INTERVAL=2';
      onRepeat(next);
    } else if (rule === 'weekdays') {
      onRepeat(weekly + days[(selected.getDay() + 6) % 7]);
    } else {
      onRepeat(rule === 'none' ? '' : rule);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (next)
              setSide(
                window.matchMedia('(min-width: 580px) and (max-height: 480px)').matches
                  ? 'right'
                  : 'bottom',
              );
            setOpen(next);
          }}
        >
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" aria-label={t('common.selectDate')}>
              <CalendarDays className="size-3.5" /> {dateLabel}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side={side}
            align={side === 'right' ? 'center' : 'start'}
            className="w-[308px] rounded-[16px] border border-[var(--line-strong)] bg-[var(--popover-bg)] p-3.5 shadow-[var(--shadow-popover)] [@media(max-height:480px)]:p-2.5"
          >
            <div className="mb-2.5 flex gap-1 border-b border-[var(--line-2)] pb-2 [@media(max-height:480px)]:mb-1.5 [@media(max-height:480px)]:pb-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => chooseDate(key)}>
                {t('common.today')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => chooseDate(tomorrow(key))}
              >
                {t('common.tomorrow')}
              </Button>
            </div>
            <DatePickerPanel
              value={isoDate(selected)}
              todayKey={key}
              presets={[]}
              hideFooter
              onSelect={chooseDate}
              onClose={() => setOpen(false)}
            />
          </PopoverContent>
        </Popover>
        <TimePicker value={time || (repeat ? '09:00' : '')} onChange={onTime} required={!!repeat} />
        <Select value={mode} onValueChange={chooseRule}>
          <SelectTrigger aria-label={t('schedule.repeatAria')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {presets.map(([value, labelKey]) => (
              <SelectItem key={value} value={value}>
                {t(labelKey)}
              </SelectItem>
            ))}
            <SelectItem value="weekdays">{t('schedule.repeatCustomDays')}</SelectItem>
            <SelectItem value="interval">{t('schedule.repeatInterval')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Collapsible open={mode === 'weekdays'} className="data-[open=true]:mt-2">
        <div
          role="group"
            aria-label={t('schedule.weeklyDaysAria')}
            className="grid max-w-[276px] grid-cols-7 gap-1 pt-0.5 md:max-w-[206px]"
          >
            {days.map((d, i) => {
              const checked = weekdays.includes(d);
              const label = t(WEEKDAY_KEYS[i]!);
              return (
                <Button
                  key={d}
                  type="button"
                  variant={checked ? 'default' : 'outline'}
                  size="icon-sm"
                  aria-label={t('schedule.weekdayPrefix', { day: label })}
                  aria-pressed={checked}
                  disabled={checked && weekdays.length === 1}
                  className="w-full disabled:opacity-100 md:w-full"
                  onClick={() =>
                    onRepeat(
                      weekly +
                        days
                          .filter((day) => (day === d ? !checked : weekdays.includes(day)))
                          .join(','),
                    )
                  }
                >
                  {label}
                </Button>
              );
          })}
        </div>
      </Collapsible>

      <Collapsible open={mode === 'interval'} className="data-[open=true]:mt-2">
        <div className="space-y-2 rounded-[7px] border border-[var(--line)] bg-[var(--card-2)] p-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--fg)]">
              <span>{t('schedule.every')}</span>
              <Input
                type="number"
                min={1}
                max={365}
                aria-label={t('schedule.intervalValueAria')}
                value={intervalValue}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(365, Math.floor(Number(e.target.value) || 1)));
                  onRepeat(`FREQ=${intervalFreq};INTERVAL=${n}`);
                }}
                className="h-8 w-[72px] tabular-nums"
              />
              <Select
                value={intervalFreq}
                onValueChange={(v) => onRepeat(`FREQ=${v};INTERVAL=${intervalValue}`)}
              >
                <SelectTrigger aria-label={t('schedule.intervalUnitAria')} className="h-8 w-auto min-w-[92px] whitespace-nowrap">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAILY">{t('schedule.unitDay')}</SelectItem>
                  <SelectItem value="WEEKLY">{t('schedule.unitWeek')}</SelectItem>
                  <SelectItem value="MONTHLY">{t('schedule.unitMonth')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--muted)] hover:text-[var(--fg)]"
            >
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-[260ms] ease-[var(--ease-out)]',
                  showAdvanced && 'rotate-180',
                )}
              />
              {t('schedule.advancedRule')}
            </button>

            <Collapsible open={showAdvanced}>
              <div className="space-y-1 pt-0.5">
                <Input
                  aria-label={t('schedule.rruleAria')}
                  aria-invalid={rruleInvalid}
                  value={repeat}
                  onChange={(e) => onRepeat(e.target.value)}
                  placeholder="FREQ=WEEKLY;INTERVAL=2"
                  className="font-mono text-[12px]"
                />
                {rruleInvalid && (
                  <InlineAlert variant="inline" className="text-[11.5px]">
                    {t('schedule.rruleHint')}
                  </InlineAlert>
                )}
              </div>
            </Collapsible>
        </div>
      </Collapsible>
    </div>
  );
}

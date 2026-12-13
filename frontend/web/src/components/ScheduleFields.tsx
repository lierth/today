import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { api } from '@/lib/api';
import { keys } from '@/lib/queries';
import { isoDate, tomorrow } from '@/lib/schedule';
import { Button } from './ui/button';
import { Calendar } from './ui/calendar';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { TimePicker } from './TimePicker';

const presets = [
  ['none', '不重复'],
  ['FREQ=DAILY', '每天'],
  ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '工作日'],
  ['FREQ=WEEKLY', '每周'],
  ['FREQ=MONTHLY', '每月'],
] as const;
const days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const weekly = 'FREQ=WEEKLY;BYDAY=';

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
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<'right' | 'bottom'>('bottom');
  const [choice, setChoice] = useState<string>();
  const today = useQuery({ queryKey: keys.day, queryFn: api.day });
  const key = today.data?.key ?? isoDate(new Date());
  const selected = new Date((date || key) + 'T12:00:00');
  const preset = presets.find(([rule]) => rule === (repeat || 'none'));
  const weekdays = repeat.startsWith(weekly) ? repeat.slice(weekly.length).split(',') : [];
  const byDay = weekdays.length > 0 && weekdays.every((d) => days.includes(d));
  const mode = choice ?? preset?.[0] ?? (byDay ? 'weekdays' : 'custom');
  // Show the same first weekday the store will schedule, including weekends.
  if (byDay) {
    const start = (selected.getDay() + 6) % 7;
    const offset = Math.min(...weekdays.map((day) => (days.indexOf(day) - start + 7) % 7));
    selected.setDate(selected.getDate() + offset);
  }
  const first = isoDate(selected);
  const dateLabel = first === key ? '今天' : first === tomorrow(key) ? '明天' : first;

  function chooseDate(next: string) {
    onDate(next);
    setOpen(false);
  }

  function chooseRule(rule: string) {
    setChoice(rule === 'custom' || rule === 'weekdays' ? rule : undefined);
    if (rule === 'custom') onRepeat(repeat || 'FREQ=WEEKLY;INTERVAL=2');
    else if (rule === 'weekdays') onRepeat(weekly + days[(selected.getDay() + 6) % 7]);
    else onRepeat(rule === 'none' ? '' : rule);
  }

  return (
    <>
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
            <Button type="button" variant="outline" size="sm" aria-label="选择日期">
              <CalendarDays className="size-3.5" /> {dateLabel}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side={side}
            align={side === 'right' ? 'center' : 'start'}
            className="w-auto p-0"
          >
            <div className="flex gap-1 border-b border-[var(--line-2)] p-2 [@media(max-height:480px)]:py-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => chooseDate(key)}>
                今天
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => chooseDate(tomorrow(key))}
              >
                明天
              </Button>
            </div>
            <Calendar
              className="[@media(max-height:480px)]:p-2 [@media(max-height:480px)]:[--cell-size:28px]"
              mode="single"
              required
              today={new Date(key + 'T12:00:00')}
              selected={selected}
              defaultMonth={selected}
              onSelect={(d) => chooseDate(isoDate(d))}
            />
          </PopoverContent>
        </Popover>
        <TimePicker value={time || (repeat ? '09:00' : '')} onChange={onTime} required={!!repeat} />
        <Select value={mode} onValueChange={chooseRule}>
          <SelectTrigger aria-label="重复">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {presets.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
            <SelectItem value="weekdays">每周指定日</SelectItem>
            <SelectItem value="custom">高级规则</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {mode === 'weekdays' && (
        <div
          role="group"
          aria-label="每周重复日期"
          className="grid max-w-[276px] grid-cols-7 gap-1 md:max-w-[206px]"
        >
          {days.map((d, i) => {
            const checked = weekdays.includes(d);
            const label = '一二三四五六日'[i];
            return (
              <Button
                key={d}
                type="button"
                variant={checked ? 'default' : 'outline'}
                size="icon-sm"
                aria-label={'周' + label}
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
      )}
      {mode === 'custom' && (
        <Input
          aria-label="重复规则"
          value={repeat}
          onChange={(e) => onRepeat(e.target.value)}
          placeholder="FREQ=WEEKLY;INTERVAL=2"
          className="font-mono"
        />
      )}
    </>
  );
}

import { useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Button } from './ui/button';
import { Clock } from 'lucide-react';

export function TimePicker({
  value,
  onChange,
  required = false,
}: {
  value: string;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [hour, minute] = (draft || value || '09:00').split(':');
  function accept(time: string) {
    onChange(time);
    setDraft(null);
  }
  return (
    <Popover
      open={draft !== null}
      onOpenChange={(open) => setDraft(open ? value || '09:00' : null)}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label="选择时间">
          <Clock className="size-3.5" />
          {value || '全天'}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] space-y-3 p-3" align="start">
        <div className="flex items-center gap-2">
          <Select value={hour} onValueChange={(v) => setDraft(`${v}:${minute}`)}>
            <SelectTrigger aria-label="小时">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((v) => (
                <SelectItem key={v} value={v}>
                  {v} 时
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span>:</span>
          <Select value={minute} onValueChange={(v) => setDraft(`${hour}:${v}`)}>
            <SelectTrigger aria-label="分钟">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0')).map((v) => (
                <SelectItem key={v} value={v}>
                  {v} 分
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center justify-end gap-2">
          {!required && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mr-auto"
              onClick={() => accept('')}
            >
              设为全天
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => draft && accept(draft)}>
            确定
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

import type { FormEvent, Ref } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

export interface InlineQuickFormProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  placeholder: string;
  submitLabel: string;
  ariaLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  maxLength?: number;
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * Single-box rounded quick-add input bar with an embedded compact submit button.
 */
export function InlineQuickForm({
  value,
  onChange,
  onSubmit,
  placeholder,
  submitLabel,
  ariaLabel,
  disabled = false,
  busy = false,
  maxLength,
  className,
  inputRef,
}: InlineQuickFormProps) {
  return (
    <form
      onSubmit={onSubmit}
      className={cn(
        'flex h-10 items-center gap-1.5 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] pr-1.5 pl-3 transition-colors focus-within:border-[var(--accent)]',
        className,
      )}
    >
      <input
        ref={inputRef}
        aria-label={ariaLabel || placeholder}
        placeholder={placeholder}
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--fg)] outline-none placeholder:text-[var(--muted)]"
      />
      <Button
        type="submit"
        size="xs"
        disabled={disabled || busy || !value.trim()}
        className="h-7 shrink-0 px-2.5"
      >
        {submitLabel}
      </Button>
    </form>
  );
}

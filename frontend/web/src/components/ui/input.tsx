import * as React from 'react';
import { cn } from '@/lib/utils';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-9 w-full min-w-0 rounded-[9px] border border-input bg-card px-3 text-[13.5px] text-foreground transition-[border-color,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-[var(--muted)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:h-[30px] md:rounded-[var(--radius-control)] md:px-2.5 md:text-[12.5px]',
        'focus:border-[var(--accent)]',
        'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
        className,
      )}
      {...props}
    />
  );
}

export { Input };

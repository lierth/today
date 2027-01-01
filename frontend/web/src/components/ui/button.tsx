import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Slot } from '@radix-ui/react-slot';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[9px] md:rounded-[var(--radius-control)] text-[13px] md:text-[12.5px] font-medium whitespace-nowrap transition-[color,background-color,border-color,transform,filter] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-[0.97] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:brightness-[1.08]',
        destructive:
          'border border-transparent bg-[var(--error)] text-[var(--accent-fg)] hover:brightness-110 focus-visible:outline-[var(--error)]',
        destructiveOutline:
          'border border-[color-mix(in_srgb,var(--error)_35%,transparent)] bg-transparent text-[var(--error)] hover:bg-[var(--error-soft)] focus-visible:outline-[var(--error)]',
        outline: 'border bg-card text-foreground shadow-(--shadow-button) hover:border-muted-foreground',
        secondary:
          'border bg-card text-foreground shadow-(--shadow-button) hover:border-muted-foreground',
        ghost:
          'text-ctl-fg hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground',
        link: 'text-ctl-fg underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 gap-1.5 px-3.5 md:h-[28px] md:px-3',
        xs: 'h-7 gap-1 rounded-[7px] px-2 text-[12px] md:h-6 md:px-2',
        sm: 'h-8 gap-1 rounded-[8px] px-2.5 text-[12.5px] md:h-[27px] md:rounded-[var(--radius-control)] md:px-2.5 md:text-[12.5px]',
        lg: 'h-10 px-4 md:h-9 md:px-4',
        icon: 'size-8 rounded-[8px] md:size-[26px] md:rounded-[7px]',
        'icon-xs': 'size-7 md:size-6',
        'icon-sm': 'size-8 rounded-[8px] md:size-[26px] md:rounded-[7px]',
        'icon-lg': 'size-9 rounded-[9px] md:size-9 md:rounded-[7px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };

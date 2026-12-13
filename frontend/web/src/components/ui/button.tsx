import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Slot } from '@radix-ui/react-slot';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-[12.5px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:brightness-[1.08]',
        destructive:
          'text-ctl-fg hover:bg-error-soft hover:text-error focus-visible:bg-error-soft focus-visible:text-error',
        outline: 'border bg-card shadow-(--shadow-button) hover:border-muted-foreground',
        secondary: 'border bg-card shadow-(--shadow-button) hover:border-muted-foreground',
        ghost:
          'text-ctl-fg hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground',
        link: 'text-ctl-fg underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-3 md:h-[27px]',
        xs: 'h-6 gap-1 px-2 text-xs',
        sm: 'h-8 gap-1.5 px-2.5 md:h-[27px]',
        lg: 'h-10 px-4',
        icon: 'size-9 rounded-[7px] md:size-[26px]',
        'icon-xs': 'size-6',
        'icon-sm': 'size-9 rounded-[7px] md:size-[26px]',
        'icon-lg': 'size-10 rounded-[7px]',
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

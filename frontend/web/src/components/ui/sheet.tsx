import * as React from 'react';
import { cn } from '@/lib/utils';
import { translate } from '@/lib/i18n';
import { XIcon } from 'lucide-react';
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { useSwipeDismiss } from '@/lib/useSwipeDismiss';

let bottomSheetOpenCount = 0;

function SheetDepthEffect() {
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    bottomSheetOpenCount += 1;
    document.documentElement.dataset['sheetDepth'] = 'open';
    return () => {
      bottomSheetOpenCount = Math.max(0, bottomSheetOpenCount - 1);
      if (bottomSheetOpenCount === 0) {
        delete document.documentElement.dataset['sheetDepth'];
      }
    };
  }, []);
  return null;
}

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

const SheetOverlay = React.forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Overlay>,
  React.ComponentProps<typeof SheetPrimitive.Overlay>
>(function SheetOverlay({ className, ...props }, ref) {
  return (
    <SheetPrimitive.Overlay
      ref={ref}
      data-slot="sheet-overlay"
      className={cn(
        'fixed inset-x-0 top-0 bottom-[calc(0px-var(--bottom-fix,0px))] z-[var(--z-overlay)] bg-[var(--overlay)]',
        className,
      )}
      {...props}
    />
  );
});

function SheetContent({
  className,
  children,
  side = 'right',
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'top' | 'right' | 'bottom' | 'left';
  showCloseButton?: boolean;
}) {
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  const swipe = useSwipeDismiss({
    enabled: side === 'bottom',
    onDismiss: () => {
      closeRef.current?.click();
    },
  });

  const mergedStyle =
    side === 'bottom' && swipe.style ? { ...props.style, ...swipe.style } : props.style;

  const isInsideOwnSheet = (target: EventTarget | null) =>
    target instanceof Node && Boolean(swipe.sheetRef.current?.contains(target));

  return (
    <SheetPortal>
      <SheetOverlay ref={swipe.overlayRef as React.Ref<HTMLDivElement>} />
      <SheetPrimitive.Content
        ref={swipe.sheetRef}
        data-slot="sheet-content"
        data-side={side}
        data-dragging={swipe.dragging ? 'true' : undefined}
        {...props}
        style={mergedStyle}
        onTouchStart={(e) => {
          props.onTouchStart?.(e);
          if (side === 'bottom' && isInsideOwnSheet(e.target)) {
            swipe.handlers.onTouchStart(e);
          }
        }}
        onTouchMove={(e) => {
          props.onTouchMove?.(e);
          if (side === 'bottom' && isInsideOwnSheet(e.target)) {
            swipe.handlers.onTouchMove(e);
          }
        }}
        onTouchEnd={(e) => {
          props.onTouchEnd?.(e);
          if (side === 'bottom' && isInsideOwnSheet(e.target)) {
            swipe.handlers.onTouchEnd();
          }
        }}
        onTouchCancel={(e) => {
          props.onTouchCancel?.(e);
          if (side === 'bottom' && isInsideOwnSheet(e.target)) {
            swipe.handlers.onTouchCancel();
          }
        }}
        className={cn(
          'fixed z-[var(--z-overlay)] flex flex-col gap-4 bg-background shadow-[var(--shadow-dialog)] outline-none',
          side === 'right' &&
            'top-0 right-0 bottom-[calc(0px-var(--bottom-fix,0px))] w-3/4 border-l pt-[var(--desktop-top-offset)] pb-[env(safe-area-inset-bottom)] sm:max-w-sm',
          side === 'left' &&
            'top-0 bottom-[calc(0px-var(--bottom-fix,0px))] left-0 w-3/4 border-r pt-[var(--desktop-top-offset)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] sm:max-w-sm',
          side === 'top' &&
            'inset-x-0 top-0 h-auto border-b pt-[max(var(--mobile-safe-top),var(--desktop-top-offset))]',
          side === 'bottom' &&
            'inset-x-0 bottom-[calc(0px-var(--bottom-fix,0px))] h-auto rounded-t-[20px] border-t pb-[var(--safe-bottom)]',
          className,
        )}
      >
        {/* Hidden close button lets pull-to-dismiss cleanly trigger Radix Root onOpenChange(false) */}
        {side === 'bottom' && <SheetDepthEffect />}
        <SheetPrimitive.Close ref={closeRef} className="sr-only" tabIndex={-1} aria-hidden>
          {translate('common.close')}
        </SheetPrimitive.Close>
        {side === 'bottom' && (
          <div
            data-sheet-grabber
            aria-hidden
            className="flex w-full shrink-0 touch-none items-center justify-center pt-2 pb-1"
          >
            <span className="h-1 w-9 rounded-full bg-[var(--line-strong)]/70" />
          </div>
        )}
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            className={cn(
              'absolute grid size-7 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--fg-2)] ring-offset-background transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-[0.92] focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none md:rounded-[7px] md:bg-transparent md:text-[var(--muted)] md:hover:bg-[var(--surface-2)] md:hover:text-[var(--fg)] data-[state=open]:bg-secondary',
              side === 'bottom'
                ? 'top-3.5'
                : side === 'top'
                  ? 'top-[calc(14px+max(var(--mobile-safe-top),var(--desktop-top-offset)))]'
                  : 'top-[calc(14px+var(--desktop-top-offset))]',
              side === 'right' ? 'right-[calc(14px+env(safe-area-inset-right))]' : 'right-3.5',
            )}
          >
            <XIcon className="size-4" />
            <span className="sr-only">{translate('common.close')}</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn('flex flex-col gap-1.5 p-4', className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn('mt-auto flex flex-col gap-2 p-4', className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('font-semibold text-foreground', className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetDepthEffect,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};

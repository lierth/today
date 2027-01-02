'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { translate } from '@/lib/i18n';
import { XIcon } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { Button } from '@/components/ui/button';
import { SheetDepthEffect } from '@/components/ui/sheet';
import { useIsMobile } from '@/lib/useIsMobile';
import { useSwipeDismiss } from '@/lib/useSwipeDismiss';

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentProps<typeof DialogPrimitive.Overlay>
>(function DialogOverlay({ className, ...props }, ref) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      data-slot="dialog-overlay"
      className={cn(
        'fixed inset-x-0 top-0 bottom-[calc(0px-var(--bottom-fix,0px))] z-[var(--z-overlay)] bg-[var(--overlay)]',
        className,
      )}
      {...props}
    />
  );
});

function DialogContent({
  className,
  children,
  showCloseButton = true,
  mobileMode = 'sheet',
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  mobileMode?: 'sheet' | 'center';
}) {
  // URL-driven dialogs have no Radix trigger to restore focus to.
  const opener = React.useRef<HTMLElement | null>(null);
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  const isMobile = useIsMobile();
  const asMobileSheet = isMobile && mobileMode === 'sheet';
  const isZeroPad = typeof className === 'string' && /(?:^|\s)p-0(?:\s|$)/.test(className);
  const swipe = useSwipeDismiss({
    enabled: asMobileSheet,
    onDismiss: () => {
      closeRef.current?.click();
    },
  });
  const mergedStyle =
    asMobileSheet && swipe.style ? { ...props.style, ...swipe.style } : props.style;

  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay ref={swipe.overlayRef as React.Ref<HTMLDivElement>} />
      <DialogPrimitive.Content
        ref={swipe.sheetRef}
        data-slot="dialog-content"
        data-mobile-sheet={asMobileSheet ? 'true' : undefined}
        data-dragging={asMobileSheet && swipe.dragging ? 'true' : undefined}
        onOpenAutoFocus={(e) => {
          opener.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          onOpenAutoFocus?.(e);
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e);
          const target = opener.current;
          if (e.defaultPrevented || !target?.isConnected || target === document.body) return;
          e.preventDefault();
          target.focus({ preventScroll: true });
        }}
        {...props}
        style={mergedStyle}
        onTouchStart={(e) => {
          props.onTouchStart?.(e);
          if (asMobileSheet) swipe.handlers.onTouchStart(e);
        }}
        onTouchMove={(e) => {
          props.onTouchMove?.(e);
          if (asMobileSheet) swipe.handlers.onTouchMove(e);
        }}
        onTouchEnd={(e) => {
          props.onTouchEnd?.(e);
          if (asMobileSheet) swipe.handlers.onTouchEnd();
        }}
        onTouchCancel={(e) => {
          props.onTouchCancel?.(e);
          if (asMobileSheet) swipe.handlers.onTouchCancel();
        }}
        className={cn(
          'fixed z-[var(--z-overlay)] flex flex-col gap-4 overflow-y-auto border bg-card shadow-(--shadow-dialog) outline-none',
          !asMobileSheet &&
            'top-[calc(var(--today-vvt,0px)+var(--today-vvh,100dvh)/2)] left-1/2 max-h-[calc(var(--today-vvh,100dvh)-max(2rem,max(var(--desktop-top-offset),var(--mobile-safe-top))+env(safe-area-inset-bottom)+24px))] w-[calc(100%-2rem)] max-w-[600px] -translate-x-1/2 -translate-y-1/2 rounded-2xl p-5 transition-[top,max-height] duration-[150ms] ease-[var(--ease-out)]',
          className,
          asMobileSheet &&
            'inset-x-0 top-auto right-0 bottom-[calc(0px-var(--bottom-fix,0px))] left-0 max-h-[min(90dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))] w-full max-w-none translate-x-0 translate-y-0 rounded-t-[22px] rounded-b-none border-x-0 border-b-0',
          asMobileSheet && !isZeroPad && 'px-5 pt-2.5 pb-[calc(var(--safe-bottom)+16px)]',
          asMobileSheet && isZeroPad && 'p-0',
        )}
      >
        {asMobileSheet && <SheetDepthEffect />}
        {asMobileSheet && !showCloseButton && (
          <DialogPrimitive.Close ref={closeRef} className="sr-only" tabIndex={-1} aria-hidden="true">
            {translate('common.close')}
          </DialogPrimitive.Close>
        )}
        {asMobileSheet && (
          <div
            data-sheet-grabber
            aria-hidden="true"
            className={cn(
              'mx-auto h-1 w-9 shrink-0 touch-none rounded-full bg-[var(--line-strong)]',
              isZeroPad ? 'mt-2.5 mb-0' : 'mb-1',
            )}
          />
        )}
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            ref={asMobileSheet ? closeRef : undefined}
            data-slot="dialog-close"
            className={cn(
              "absolute grid place-items-center transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] active:scale-[0.92] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
              asMobileSheet
                ? 'top-4 right-4 size-7 rounded-full bg-[var(--surface-2)] text-[var(--fg-2)] hover:text-[var(--fg)] md:rounded-[7px] md:bg-transparent md:text-[var(--muted)] md:hover:bg-[var(--surface-2)] md:hover:text-[var(--fg)]'
                : 'top-3 right-3 size-7 rounded-full bg-[var(--surface-2)] text-[var(--fg-2)] md:top-3.5 md:right-3.5 md:size-[26px] md:rounded-[7px] md:bg-transparent md:text-[var(--muted)] md:hover:bg-[var(--surface-2)] md:hover:text-[var(--fg)]',
            )}
          >
            <XIcon />
            <span className="sr-only">{translate('common.close')}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex shrink-0 flex-col gap-2 pr-8 text-left wrap-anywhere', className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex shrink-0 flex-row items-center justify-end gap-2 max-md:grid max-md:auto-cols-fr max-md:grid-flow-col max-md:gap-2.5 max-md:pt-1 max-md:[&>button]:h-11 max-md:[&>button]:rounded-[12px] max-md:[&>button]:text-[15px] max-md:[&>button]:font-semibold',
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">{translate('common.close')}</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-[17px] font-semibold tracking-[-0.01em] md:text-[15px]', className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-[13px] text-[var(--fg-2)] md:text-[12.5px] md:text-ctl-fg', className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};

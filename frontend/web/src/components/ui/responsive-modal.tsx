import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from './sheet';
import { useIsMobile } from '@/lib/useIsMobile';
import { cn } from '@/lib/utils';

export interface ResponsiveModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMobileOpenChange?: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  mobileShowCloseButton?: boolean;
  mobileContentClassName?: string;
  mobileHeaderClassName?: string;
  mobileTitleClassName?: string;
  desktopContentClassName?: string;
  desktopHeaderClassName?: string;
  desktopTitleClassName?: string;
  onOpenAutoFocus?: React.ComponentProps<typeof DialogContent>['onOpenAutoFocus'];
  dataMorphTarget?: string;
  children: React.ReactNode;
}

/**
 * Thin responsive dialog wrapper: bottom Sheet on mobile, centered Dialog on desktop.
 * Keeps accessible Title + Description mounted on both branches.
 */
export function ResponsiveModal({
  open,
  onOpenChange,
  onMobileOpenChange,
  title,
  description,
  mobileShowCloseButton = false,
  mobileContentClassName,
  mobileHeaderClassName,
  mobileTitleClassName,
  desktopContentClassName,
  desktopHeaderClassName,
  desktopTitleClassName,
  onOpenAutoFocus,
  dataMorphTarget,
  children,
}: ResponsiveModalProps) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={onMobileOpenChange ?? onOpenChange}>
        <SheetContent
          side="bottom"
          showCloseButton={mobileShowCloseButton}
          data-morph-target={dataMorphTarget}
          onOpenAutoFocus={onOpenAutoFocus}
          className={cn(
            'flex max-h-[min(88dvh,calc(var(--today-vvh,100dvh)-var(--mobile-safe-top)-12px))] flex-col gap-0 overflow-hidden bg-[var(--bg)] p-0',
            mobileContentClassName,
          )}
        >
          <SheetHeader
            className={cn(
              'shrink-0 border-b border-[var(--line-2)] px-4 pt-1 pb-2.5',
              mobileHeaderClassName,
            )}
          >
            <SheetTitle
              className={cn('text-center text-[15px] font-semibold', mobileTitleClassName)}
            >
              {title}
            </SheetTitle>
            {description ? (
              <SheetDescription className="sr-only">{description}</SheetDescription>
            ) : null}
          </SheetHeader>
          {children}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-morph-target={dataMorphTarget}
        onOpenAutoFocus={onOpenAutoFocus}
        className={cn(
          'flex max-h-[min(86dvh,calc(var(--today-vvh,100dvh)-var(--desktop-top-offset)-env(safe-area-inset-bottom)-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[460px]',
          desktopContentClassName,
        )}
      >
        <DialogHeader
          className={cn(
            'shrink-0 border-b border-[var(--line-2)] px-4 py-3',
            desktopHeaderClassName,
          )}
        >
          <DialogTitle className={cn('text-[15px]', desktopTitleClassName)}>{title}</DialogTitle>
          {description ? (
            <DialogDescription className="sr-only">{description}</DialogDescription>
          ) : null}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

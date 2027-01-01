import { createContext, useContext, useState, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from './ui/sheet';
import { Button } from './ui/button';
import { useIsMobile } from '@/lib/useIsMobile';
import { useI18n } from '@/lib/i18n';

type Ask = (title: string, description: string, destructive?: boolean) => Promise<boolean>;
const Context = createContext<Ask>(async () => false);
export const useConfirm = () => useContext(Context);
export class ActionCancelled extends Error {}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const isMobile = useIsMobile();
  const { t } = useI18n();
  const [question, setQuestion] = useState<{
    title: string;
    description: string;
    destructive: boolean;
  } | null>(null);
  const answer = useRef<((value: boolean) => void) | null>(null);
  const finish = (value: boolean) => {
    answer.current?.(value);
    answer.current = null;
    setQuestion(null);
  };
  const ask: Ask = (title, description, destructive = true) =>
    new Promise((resolve) => {
      answer.current?.(false);
      answer.current = resolve;
      setQuestion({ title, description, destructive });
    });
  return (
    <Context.Provider value={ask}>
      {children}
      {isMobile ? (
        <Sheet
          open={Boolean(question)}
          onOpenChange={(open) => {
            if (!open) finish(false);
          }}
        >
          <SheetContent
            side="bottom"
            showCloseButton={false}
            data-action-sheet="confirm"
            aria-describedby="confirm-description"
            className="gap-2 rounded-t-none border-0 bg-transparent px-2.5 pt-0 pb-[var(--safe-bottom)] shadow-none [&>[data-sheet-grabber]]:hidden"
          >
            <div className="overflow-hidden rounded-[14px] border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_95%,transparent)] backdrop-blur-xl">
              <div className="px-4 py-3.5 text-center">
                <SheetTitle asChild>
                  <h2 className="text-[14px] font-semibold text-[var(--fg)]">{question?.title}</h2>
                </SheetTitle>
                {question?.description && (
                  <SheetDescription
                    id="confirm-description"
                    className="mt-1 text-[12.5px] leading-snug text-[var(--muted)]"
                  >
                    {question.description}
                  </SheetDescription>
                )}
              </div>
              <button
                type="button"
                onClick={() => finish(true)}
                className={`flex h-12 w-full items-center justify-center border-t border-[var(--line-2)] text-[16px] font-semibold transition-colors active:bg-[var(--surface-2)] ${
                  question?.destructive ? 'text-[var(--error)]' : 'text-[var(--accent)]'
                }`}
              >
                {t('common.confirm')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => finish(false)}
              className="flex h-12 w-full items-center justify-center rounded-[14px] border border-[var(--line)] bg-[var(--surface)] text-[16px] font-semibold text-[var(--fg)] transition-colors active:bg-[var(--surface-2)]"
            >
              {t('common.cancel')}
            </button>
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog
          open={Boolean(question)}
          onOpenChange={(open) => {
            if (!open) finish(false);
          }}
        >
          <DialogContent className="max-w-[360px] gap-4" aria-describedby="confirm-description">
            <DialogHeader>
              <DialogTitle>{question?.title}</DialogTitle>
              <DialogDescription id="confirm-description">
                {question?.description}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="secondary" onClick={() => finish(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant={question?.destructive ? 'destructive' : 'default'}
                onClick={() => finish(true)}
              >
                {t('common.confirm')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Context.Provider>
  );
}

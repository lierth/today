import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui/button';
import { translate } from '@/lib/i18n';

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Theme-aware error boundary for route crashes and chunk-load failures.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || translate('errorBoundary.fallbackMessage'),
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Today ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  override render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-[var(--app-vh)] items-center justify-center bg-[var(--bg)] p-6 text-[var(--fg)]">
        <div className="w-full max-w-sm rounded-[10px] border border-[var(--line-strong)] bg-[var(--surface)] p-6 text-center">
          <div className="mx-auto mb-3 grid size-10 place-items-center rounded-[6px] bg-[var(--accent-soft)] text-[18px] font-bold text-[var(--accent)]">
            !
          </div>
          <h1 className="text-[17px] font-semibold">{translate('errorBoundary.title')}</h1>
          <p className="mt-1.5 text-[13px] text-[var(--muted)]">{this.state.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button onClick={this.handleReload}>{translate('errorBoundary.reload')}</Button>
            <Button variant="outline" onClick={() => (window.location.href = '/')}>
              {translate('errorBoundary.backHome')}
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
